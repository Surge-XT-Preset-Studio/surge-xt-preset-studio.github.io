/*
 * This file is appended to Emscripten's modularized surge.js by
 * scripts/build-preview.sh. It intentionally does not import or fetch the glue,
 * Wasm binary, or filesystem package in AudioWorkletGlobalScope.
 */
(() => {
  const SURGE_RENDER_QUANTUM = 128;
  const SURGE_BLOCK_SIZE = 32;
  const SURGE_MAX_PATCH_BYTES = 64 * 1024 * 1024;
  const SURGE_MAX_EVENTS = 32_768;
  const FLOAT_BYTES = 4;

  function surgeErrorMessage(value) {
    if (value instanceof Error) return value.message;
    return typeof value === 'string' ? value : 'Unknown Surge worklet error.';
  }

  function surgeBytes(value) {
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    throw new TypeError('Expected an ArrayBuffer or typed-array view.');
  }

  class SurgeWorkletProcessor extends AudioWorkletProcessor {
    constructor() {
      super();

      this._module = null;
      this._initializing = null;
      this._disposed = false;
      this._failed = false;
      this._patchLoaded = false;
      this._outputLeft = 0;
      this._outputRight = 0;

      this._playing = false;
      this._loop = true;
      this._events = [];
      this._duration = 0;
      this._durationFrames = 0;
      this._positionFrames = 0;
      this._cycleStartFrame = 0;
      this._eventIndex = 0;
      this._framesSinceProgress = 0;
      this._progressIntervalFrames = Math.max(1, Math.round(sampleRate / 10));

      this.port.onmessage = (event) => {
        const message = event.data;
        if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
          this._postError(null, 'Malformed message sent to the Surge worklet.');
          return;
        }

        Promise.resolve(this._handleMessage(message)).catch((value) => {
          this._postError(message, surgeErrorMessage(value));
        });
      };
      this.port.onmessageerror = () => {
        this._postError(null, 'The Surge worklet could not deserialize a message.');
      };
    }

    async _handleMessage(message) {
      if (message.type === 'INIT') {
        if (!this._module) {
          if (!this._initializing) {
            this._initializing = this._initialize(message);
          }
          try {
            await this._initializing;
          } finally {
            this._initializing = null;
          }
        }
        this._ack(message);
        return;
      }

      if (message.type === 'DISPOSE') {
        if (this._initializing) {
          try {
            await this._initializing;
          } catch {
            // Disposal still proceeds after a failed initialization.
          }
        }
        this._disposeModule();
        this._disposed = true;
        this._ack(message);
        return;
      }

      if (this._disposed) throw new Error('The Surge worklet has been disposed.');
      if (!this._module) {
        if (this._initializing) await this._initializing;
        else throw new Error('The Surge worklet has not received a valid INIT message.');
      }
      if (this._failed) throw new Error('The Surge worklet is in a failed state; reinitialize it.');

      switch (message.type) {
        case 'LOAD_FXP':
          this._loadFxp(message);
          break;
        case 'PLAY':
          this._play(message);
          break;
        case 'STOP': {
          const duration = this._duration;
          this._stopAndReset();
          this._postProgress(0, duration);
          this._ack(message, { playing: false });
          break;
        }
        default:
          throw new Error(`Unsupported Surge worklet message: ${message.type}`);
      }
    }

    async _initialize(message) {
      if (typeof createSurgeModule !== 'function') {
        throw new Error(
          'createSurgeModule is missing. surge-worklet.js must contain the Emscripten glue followed by js/surge-worklet.js.',
        );
      }
      if (!(message.wasmModule instanceof WebAssembly.Module)) {
        throw new TypeError('INIT requires a precompiled WebAssembly.Module.');
      }
      const dataBytes = surgeBytes(message.dataBuffer);
      if (dataBytes.byteLength === 0) throw new Error('INIT received an empty surge.data package.');
      this._installWorkletEntropy(message.randomSeed);

      // Keep a standalone ArrayBuffer for Emscripten's file-packager callback.
      // Returning it here prevents the generated loader from using fetch/XHR in
      // AudioWorkletGlobalScope.
      const dataBuffer = dataBytes.byteOffset === 0 && dataBytes.byteLength === dataBytes.buffer.byteLength
        ? dataBytes.buffer
        : dataBytes.buffer.slice(dataBytes.byteOffset, dataBytes.byteOffset + dataBytes.byteLength);

      try {
        const module = await createSurgeModule({
          // Emscripten 3.1.64 does not honor a wasmModule option in this
          // generated loader. Supply instantiation explicitly so it never
          // falls back to shell read()/readAsync file access in the worklet.
          instantiateWasm: (imports, receiveInstance) => {
            WebAssembly.instantiate(message.wasmModule, imports).then(receiveInstance);
            return {};
          },
          getPreloadedPackage: () => dataBuffer,
          print: () => {},
          printErr: (text) => console.warn(`[surge-wasm] ${text}`),
        });
        this._module = module;

        const requiredExports = [
          '_init_synth',
          '_destroy_synth',
          '_load_fxp',
          '_send_midi',
          '_all_notes_off',
          '_process_block',
          '_malloc',
          '_free',
        ];
        for (const name of requiredExports) {
          if (typeof module[name] !== 'function') {
            throw new Error(`The Surge Wasm module does not export ${name}. Rebuild with scripts/build-preview.sh.`);
          }
        }

        if (module._init_synth(sampleRate) !== 1) {
          throw new Error(
            `Surge initialization failed at ${sampleRate} Hz. Check the preloaded /usr/share/surge-xt resources.`,
          );
        }

        this._outputLeft = module._malloc(SURGE_RENDER_QUANTUM * FLOAT_BYTES);
        if (!this._outputLeft) throw new Error('Could not allocate the Surge left output buffer.');
        this._outputRight = module._malloc(SURGE_RENDER_QUANTUM * FLOAT_BYTES);
        if (!this._outputRight) throw new Error('Could not allocate the Surge right output buffer.');
      } catch (value) {
        this._disposeModule();
        throw value;
      }
    }

    _installWorkletEntropy(seedValue) {
      if (typeof globalThis.crypto === 'object' && typeof globalThis.crypto.getRandomValues === 'function') return;
      const seed = surgeBytes(seedValue);
      if (seed.byteLength < 16) throw new Error('INIT requires a 16-byte or larger random seed.');

      // AudioWorkletGlobalScope does not consistently expose Web Crypto. Surge
      // uses entropy for musical randomness, not secrets, so seed a tiny local
      // PRNG from the main thread instead of falling back to shell /dev/random.
      let state = 0;
      for (let index = 0; index < seed.length; index += 1) state = (Math.imul(state, 31) + seed[index]) >>> 0;
      if (state === 0) state = 0x6d2b79f5;
      const nextByte = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return (value ^ (value >>> 14)) & 0xff;
      };
      const cryptoObject = globalThis.crypto || {};
      cryptoObject.getRandomValues = (view) => {
        if (!ArrayBuffer.isView(view)) throw new TypeError('Expected an integer typed array.');
        for (let index = 0; index < view.byteLength; index += 1) view[index] = nextByte();
        return view;
      };
      globalThis.crypto = cryptoObject;
    }

    _loadFxp(message) {
      const bytes = surgeBytes(message.buffer);
      if (bytes.byteLength === 0 || bytes.byteLength > SURGE_MAX_PATCH_BYTES) {
        throw new RangeError('LOAD_FXP requires between 1 byte and 64 MiB of patch data.');
      }

      const restart = this._playing;
      this._playing = false;
      this._patchLoaded = false;
      this._allNotesOff();
      this._resetTransport();

      const module = this._module;
      const pointer = module._malloc(bytes.byteLength);
      if (!pointer) {
        this._clearSchedule();
        throw new Error(`Could not allocate ${bytes.byteLength} bytes for the Surge patch.`);
      }

      try {
        // _malloc can grow memory, so acquire HEAPU8 only after allocation.
        module.HEAPU8.set(bytes, pointer);
        const loaded = module._load_fxp(pointer, bytes.byteLength);
        if (loaded !== 1) {
          throw new Error(
            'Surge rejected the patch. Expected a complete CcnK/FPCh/cjs3 FXP with valid chunk lengths or a raw sub3 chunk.',
          );
        }
      } catch (value) {
        this._clearSchedule();
        throw value;
      } finally {
        // Every allocation path, including parser failures, releases the patch.
        module._free(pointer);
      }

      this._patchLoaded = true;
      this._playing = restart;
      this._resetTransport();
      this._ack(message, { success: true, playing: restart });
      if (restart) this._postProgress(0, this._duration);
    }

    _play(message) {
      if (!this._patchLoaded) throw new Error('Load a Surge patch before sending PLAY.');
      const schedule = this._validatedSchedule(message);

      this._allNotesOff();
      this._events = schedule.events;
      this._duration = schedule.duration;
      this._durationFrames = schedule.durationFrames;
      this._loop = schedule.loop;
      this._resetTransport();
      this._playing = true;
      this._ack(message, { success: true, playing: true, duration: this._duration });
      this._postProgress(0, this._duration);
    }

    _validatedSchedule(message) {
      if (!Array.isArray(message.events) || message.events.length === 0) {
        throw new TypeError('PLAY requires a non-empty events array.');
      }
      if (message.events.length > SURGE_MAX_EVENTS) {
        throw new RangeError(`PLAY exceeds the ${SURGE_MAX_EVENTS}-event safety limit.`);
      }
      if (!Number.isSafeInteger(message.durationFrames) || message.durationFrames <= 0) {
        throw new RangeError('PLAY durationFrames must be a positive safe integer.');
      }
      if (!Number.isFinite(message.duration) || message.duration <= 0 || message.duration > 86_400) {
        throw new RangeError('PLAY duration must be a positive finite number no greater than one day.');
      }

      const events = message.events.map((event, index) => {
        if (!event || typeof event !== 'object') throw new TypeError(`Invalid MIDI event at index ${index}.`);
        const { frame, status, data1, data2 } = event;
        if (!Number.isSafeInteger(frame) || frame < 0 || frame > message.durationFrames) {
          throw new RangeError(`MIDI event ${index} has an out-of-range frame.`);
        }
        if (!Number.isInteger(status) || status < 0 || status > 255) {
          throw new RangeError(`MIDI event ${index} has an invalid status byte.`);
        }
        const kind = status & 0xf0;
        if (kind !== 0x80 && kind !== 0x90) {
          throw new RangeError(`MIDI event ${index} must be a note-on or note-off.`);
        }
        if (!Number.isInteger(data1) || data1 < 0 || data1 > 127 ||
            !Number.isInteger(data2) || data2 < 0 || data2 > 127 ||
            (kind === 0x90 && data2 === 0)) {
          throw new RangeError(`MIDI event ${index} has invalid MIDI data bytes.`);
        }

        return {
          frame,
          status,
          data1,
          data2,
          order: Number.isFinite(event.order) ? event.order : index,
          inputOrder: index,
        };
      });

      events.sort((a, b) => {
        if (a.frame !== b.frame) return a.frame - b.frame;
        const aOff = (a.status & 0xf0) === 0x80;
        const bOff = (b.status & 0xf0) === 0x80;
        if (aOff !== bOff) return aOff ? -1 : 1;
        if (a.order !== b.order) return a.order - b.order;
        return a.inputOrder - b.inputOrder;
      });

      return {
        events,
        duration: message.duration,
        durationFrames: message.durationFrames,
        loop: message.loop !== false,
      };
    }

    process(_inputs, outputs) {
      const output = outputs[0];
      if (!output || output.length === 0) return true;
      for (const channel of output) channel.fill(0);

      if (!this._module || !this._patchLoaded || !this._playing || this._failed || this._disposed) {
        return true;
      }

      try {
        const module = this._module;
        const frameCount = Math.min(SURGE_RENDER_QUANTUM, output[0].length);

        for (let blockOffset = 0; blockOffset + SURGE_BLOCK_SIZE <= frameCount; blockOffset += SURGE_BLOCK_SIZE) {
          // Clips use integer sample positions, consumed at Surge's native
          // 32-frame control boundaries. Events are never dispatched early;
          // an event inside a block is consumed at the following boundary.
          // Loop-end note-offs still precede the next iteration's note-ons.
          this._dispatchEventsAt(this._positionFrames);
          if (!this._playing) break;

          module._process_block(
            this._outputLeft + blockOffset * FLOAT_BYTES,
            this._outputRight + blockOffset * FLOAT_BYTES,
            SURGE_BLOCK_SIZE,
          );

          // Processing can grow Wasm memory; never retain a stale HEAPF32 view.
          const heap = module.HEAPF32;
          const leftStart = (this._outputLeft >> 2) + blockOffset;
          const rightStart = (this._outputRight >> 2) + blockOffset;
          output[0].set(heap.subarray(leftStart, leftStart + SURGE_BLOCK_SIZE), blockOffset);
          if (output[1]) {
            output[1].set(heap.subarray(rightStart, rightStart + SURGE_BLOCK_SIZE), blockOffset);
          }

          this._positionFrames += SURGE_BLOCK_SIZE;
          this._framesSinceProgress += SURGE_BLOCK_SIZE;
        }

        if (this._playing && this._framesSinceProgress >= this._progressIntervalFrames) {
          this._framesSinceProgress %= this._progressIntervalFrames;
          this._postProgress();
        }
      } catch (value) {
        this._failed = true;
        this._playing = false;
        for (const channel of output) channel.fill(0);
        try {
          this._allNotesOff();
        } catch {
          // The module is already marked failed and will remain silent.
        }
        this._postError(null, `Surge rendering failed: ${surgeErrorMessage(value)}`);
      }

      return true;
    }

    _dispatchEventsAt(frame) {
      while (this._playing) {
        const cycleEnd = this._cycleStartFrame + this._durationFrames;

        while (this._eventIndex < this._events.length) {
          const event = this._events[this._eventIndex];
          const eventFrame = this._cycleStartFrame + event.frame;
          if (eventFrame > frame) break;
          ++this._eventIndex;
          this._module._send_midi(event.status, event.data1, event.data2);
        }

        if (frame < cycleEnd) return;

        if (!this._loop) {
          this._playing = false;
          this._positionFrames = cycleEnd;
          this._allNotesOff();
          this._postProgress(this._duration, this._duration);
          return;
        }

        // Events at durationFrames were dispatched above. Advancing the cycle
        // now makes their note-offs precede frame-zero events at this same
        // absolute sample, rather than cutting off a retriggered voice.
        this._cycleStartFrame = cycleEnd;
        this._eventIndex = 0;
      }
    }

    _resetTransport() {
      this._positionFrames = 0;
      this._cycleStartFrame = 0;
      this._eventIndex = 0;
      this._framesSinceProgress = 0;
    }

    _clearSchedule() {
      this._playing = false;
      this._events = [];
      this._duration = 0;
      this._durationFrames = 0;
      this._resetTransport();
    }

    _stopAndReset() {
      this._allNotesOff();
      this._clearSchedule();
    }

    _allNotesOff() {
      if (this._module && typeof this._module._all_notes_off === 'function') {
        this._module._all_notes_off();
      }
    }

    _postProgress(currentTime, duration = this._duration) {
      if (currentTime === undefined) {
        const localFrame = this._loop
          ? this._positionFrames % this._durationFrames
          : Math.min(this._positionFrames, this._durationFrames);
        currentTime = (localFrame / this._durationFrames) * duration;
      }
      this._post({ type: 'PROGRESS', currentTime, duration });
    }

    _ack(message, extra = {}) {
      if (Number.isSafeInteger(message.requestId)) {
        this._post({ type: 'ACK', operation: message.type, requestId: message.requestId, ...extra });
      }
    }

    _postError(message, text) {
      const error = { type: 'ERROR', message: text };
      if (message && Number.isSafeInteger(message.requestId)) {
        error.requestId = message.requestId;
        error.operation = message.type;
      }
      this._post(error);
    }

    _post(message) {
      try {
        this.port.postMessage(message);
      } catch {
        // The AudioWorkletNode may already have closed its port during dispose.
      }
    }

    _disposeModule() {
      const module = this._module;
      this._playing = false;
      this._patchLoaded = false;
      this._clearSchedule();

      if (module) {
        try {
          if (typeof module._all_notes_off === 'function') module._all_notes_off();
        } catch {
          // Continue releasing memory even if the synth is already invalid.
        }
        try {
          if (typeof module._destroy_synth === 'function') module._destroy_synth();
        } catch {
          // Continue releasing output buffers.
        }
        if (typeof module._free === 'function') {
          if (this._outputLeft) {
            try { module._free(this._outputLeft); } catch { /* best-effort cleanup */ }
          }
          if (this._outputRight) {
            try { module._free(this._outputRight); } catch { /* best-effort cleanup */ }
          }
        }
      }

      this._outputLeft = 0;
      this._outputRight = 0;
      this._module = null;
      this._failed = false;
    }
  }

  registerProcessor('surge-xt-preview', SurgeWorkletProcessor);
})();

import { compilePreviewPattern, getPreviewPattern } from './preview-patterns.js';

const DEFAULT_PATTERN_ID = 'chords';
const MAX_PATCH_BYTES = 64 * 1024 * 1024;
const INIT_TIMEOUT_MS = 60_000;
const COMMAND_TIMEOUT_MS = 20_000;

function asError(value) {
  if (value instanceof Error) return value;
  return new Error(typeof value === 'string' ? value : 'Unknown preview error.');
}

function abortError() {
  const error = new Error('The preview engine has been disposed.');
  error.name = 'AbortError';
  return error;
}

/**
 * Browser host for the real Surge XT Wasm engine. There is deliberately no
 * substitute synthesizer: missing or invalid generated assets are reported as
 * errors rather than producing a sound that only approximates the patch.
 */
export class SurgePreviewEngine extends EventTarget {
  constructor({ assetBase = './wasm/', workletUrl = './wasm/surge-worklet.js' } = {}) {
    super();

    if (typeof assetBase !== 'string' || typeof workletUrl !== 'string') {
      throw new TypeError('assetBase and workletUrl must be strings.');
    }

    this.assetBase = assetBase === '' ? './' : assetBase.endsWith('/') ? assetBase : `${assetBase}/`;
    this.workletUrl = workletUrl;

    this.state = 'idle';
    this.patchLoaded = false;
    this.patternId = DEFAULT_PATTERN_ID;
    this.duration = getPreviewPattern(DEFAULT_PATTERN_ID).duration;

    this._context = null;
    this._node = null;
    this._initialized = false;
    this._initPromise = null;
    this._disposePromise = null;
    this._disposed = false;
    this._abortController = null;
    this._pending = new Map();
    this._nextRequestId = 1;
    this._playGeneration = 0;
  }

  async init() {
    this._throwIfDisposed();
    if (this._initialized && this._node && this._context?.state !== 'closed') return;
    if (this._initPromise) return this._initPromise;

    const pending = this._initialize();
    this._initPromise = pending;
    try {
      await pending;
    } finally {
      if (this._initPromise === pending) this._initPromise = null;
    }
  }

  async loadPatch(fxpBytes) {
    let sentToWorklet = false;
    const playbackGeneration = this._playGeneration;
    try {
      if (!(fxpBytes instanceof Uint8Array)) {
        throw new TypeError('loadPatch expects a Uint8Array containing a Surge FXP or sub3 chunk.');
      }
      if (fxpBytes.byteLength === 0) throw new RangeError('The Surge patch is empty.');
      if (fxpBytes.byteLength > MAX_PATCH_BYTES) {
        throw new RangeError('The Surge patch exceeds the 64 MiB preview safety limit.');
      }

      await this.init();
      this._throwIfDisposed();

      // Never transfer the caller's view: generation/export code may reuse it.
      const buffer = fxpBytes.slice().buffer;
      sentToWorklet = true;
      const result = await this._request('LOAD_FXP', { buffer }, [buffer]);
      this._throwIfDisposed();

      this.patchLoaded = true;
      this.dispatchEvent(new CustomEvent('patchload', { detail: { success: true } }));
      const restart = result.playing && playbackGeneration === this._playGeneration;
      this._setState(
        restart ? 'playing' : 'ready',
        restart ? 'Patch hot-swapped; preview restarted.' : 'Surge patch loaded.',
      );
      return true;
    } catch (value) {
      if (sentToWorklet) {
        this.patchLoaded = false;
        // A failed or timed-out hot swap must not leave the old patch audible.
        try {
          this._node?.port.postMessage({ type: 'STOP' });
        } catch {
          // Preserve the patch-load error, which has the actionable details.
        }
      }
      throw this._reportError(value, 'Could not load the Surge patch');
    }
  }

  async play(patternId = this.patternId) {
    const generation = ++this._playGeneration;
    try {
      const pattern = getPreviewPattern(patternId);
      if (!pattern) throw new RangeError(`Unknown preview pattern: ${patternId}`);

      this.patternId = pattern.id;
      this.duration = pattern.duration;

      await this.init();
      this._throwIfDisposed();
      if (generation !== this._playGeneration) return false;
      if (!this.patchLoaded) {
        throw new Error('Load a Surge patch before starting the audio preview.');
      }

      const context = this._context;
      if (!context || context.state === 'closed') {
        throw new Error('The preview AudioContext is not available. Initialize the preview again.');
      }
      if (context.state !== 'running') await context.resume();
      this._throwIfDisposed();
      if (generation !== this._playGeneration) return false;
      if (context.state !== 'running') {
        throw new Error(
          'Audio is blocked by the browser. Start the preview from a click or key press to allow audio.',
        );
      }

      const schedule = compilePreviewPattern(pattern, context.sampleRate);
      const result = await this._request('PLAY', {
        events: schedule.events,
        duration: schedule.duration,
        durationFrames: schedule.durationFrames,
        loop: true,
      });
      this._throwIfDisposed();
      if (generation !== this._playGeneration) return false;

      this.duration = result.duration ?? schedule.duration;
      this._setState('playing', `Playing the ${pattern.name.toLowerCase()} preview.`);
      this._emitProgress(0, this.duration);
      return true;
    } catch (value) {
      const error = this._reportError(
        value,
        'Could not start the Surge preview',
        generation === this._playGeneration,
      );
      if (generation === this._playGeneration && this._node) {
        try {
          this._node.port.postMessage({ type: 'STOP' });
        } catch {
          // The original, more useful error is retained below.
        }
      }
      throw error;
    }
  }

  stop() {
    ++this._playGeneration;
    const wasPlaying = this.state === 'playing';

    if (this._node && this._initialized) {
      try {
        this._node.port.postMessage({ type: 'STOP' });
      } catch (value) {
        this._reportError(value, 'Could not stop the Surge preview');
      }
    }

    if (this.state !== 'error' && this.state !== 'loading' && !this._disposed) {
      this._setState(
        this.patchLoaded ? 'ready' : 'idle',
        this.patchLoaded ? 'Preview stopped.' : 'Preview is not initialized.',
      );
    }
    if (wasPlaying) this._emitProgress(0, this.duration);
  }

  async dispose() {
    if (this._disposePromise) return this._disposePromise;

    this._disposed = true;
    ++this._playGeneration;
    this._abortController?.abort();

    this._disposePromise = (async () => {
      const node = this._node;
      if (node && this._initialized) {
        try {
          node.port.postMessage({ type: 'DISPOSE' });
        } catch {
          // Closing the AudioContext below also terminates the worklet.
        }
      }

      await this._closeAudio();
      this.patchLoaded = false;
      this.state = 'idle';
      this.dispatchEvent(
        new CustomEvent('statechange', {
          detail: { state: 'idle', message: 'Preview engine disposed.' },
        }),
      );
    })();

    return this._disposePromise;
  }

  async _initialize() {
    this._setState('loading', 'Loading the Surge XT audio engine…');
    await this._closeAudio();
    this.patchLoaded = false;

    try {
      if (globalThis.isSecureContext === false) {
        throw new Error('AudioWorklet requires a secure context. Serve the app over HTTPS or localhost.');
      }
      if (typeof globalThis.fetch !== 'function' || typeof globalThis.WebAssembly === 'undefined') {
        throw new Error('This browser does not provide the Fetch and WebAssembly APIs required by preview.');
      }

      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextClass) {
        throw new Error('This browser does not support AudioContext. Try a current Chrome, Firefox, or Safari.');
      }

      const context = new AudioContextClass({ latencyHint: 'interactive' });
      this._context = context;
      this._throwIfDisposed();
      if (!context.audioWorklet || typeof globalThis.AudioWorkletNode !== 'function') {
        throw new Error('This browser does not support AudioWorklet, which is required for bit-accurate preview.');
      }

      this._abortController = new AbortController();
      const { signal } = this._abortController;
      const workletPromise = this._withTimeout(
        context.audioWorklet.addModule(this.workletUrl).catch((value) => {
          throw new Error(
            `Could not load the combined AudioWorklet at "${this.workletUrl}". ` +
              `Build wasm/surge-worklet.js with scripts/build-preview.sh. ${asError(value).message}`,
          );
        }),
        INIT_TIMEOUT_MS,
        'AudioWorklet module loading timed out. This browser may not support the preview runtime.',
      );

      const [wasmBytes, dataBuffer] = await Promise.all([
        this._fetchAsset('surge.wasm', signal),
        this._fetchAsset('surge.data', signal),
        workletPromise,
      ]);
      this._throwIfDisposed();

      const magic = new Uint8Array(wasmBytes, 0, Math.min(4, wasmBytes.byteLength));
      if (magic.byteLength !== 4 || magic[0] !== 0x00 || magic[1] !== 0x61 || magic[2] !== 0x73 || magic[3] !== 0x6d) {
        throw new Error(
          `${this.assetBase}surge.wasm is not a WebAssembly binary. ` +
            'Check that the server is not returning an HTML error page and that preview assets were built.',
        );
      }

      let wasmModule;
      try {
        // Compilation intentionally happens on the main thread, not in the worklet.
        wasmModule = await this._withTimeout(
          WebAssembly.compile(wasmBytes),
          INIT_TIMEOUT_MS,
          'WebAssembly compilation timed out while preparing Surge XT.',
        );
      } catch (value) {
        throw new Error(`surge.wasm could not be compiled: ${asError(value).message}`);
      }
      this._throwIfDisposed();

      const node = new AudioWorkletNode(context, 'surge-xt-preview', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      this._node = node;
      node.port.onmessage = (event) => this._handlePortMessage(event);
      node.port.onmessageerror = () => {
        this._handleFatalError(new Error('The preview worklet sent an unreadable message.'));
      };
      node.onprocessorerror = () => {
        this._handleFatalError(new Error('The Surge AudioWorklet processor stopped unexpectedly.'));
      };
      node.connect(context.destination);

      const randomSeed = new Uint8Array(32);
      if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(randomSeed);
      else for (let index = 0; index < randomSeed.length; index += 1) randomSeed[index] = Math.random() * 256;

      await this._request(
        'INIT',
        { wasmModule, dataBuffer, randomSeed },
        [dataBuffer],
        INIT_TIMEOUT_MS,
      );
      this._throwIfDisposed();

      this._initialized = true;
      this._setState('ready', 'Surge XT audio engine ready. Load a patch to preview it.');
    } catch (value) {
      await this._closeAudio();
      throw this._reportError(value, 'Preview initialization failed');
    }
  }

  _withTimeout(promise, timeoutMs, message) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  async _fetchAsset(filename, signal) {
    const url = `${this.assetBase}${filename}`;
    let response;
    try {
      response = await fetch(url, { signal, cache: 'default' });
    } catch (value) {
      if (signal.aborted) throw abortError();
      throw new Error(`Could not fetch preview asset "${url}": ${asError(value).message}`);
    }

    if (!response.ok) {
      throw new Error(
        `Preview asset "${url}" is missing (HTTP ${response.status}). ` +
          'Run scripts/build-preview.sh and see PREVIEW_SETUP.md for asset installation.',
      );
    }

    let buffer;
    try {
      buffer = await response.arrayBuffer();
    } catch (value) {
      throw new Error(`Could not read preview asset "${url}": ${asError(value).message}`);
    }
    if (buffer.byteLength === 0) {
      throw new Error(`Preview asset "${url}" is empty. Rebuild the Surge Wasm assets.`);
    }
    return buffer;
  }

  _request(type, payload = {}, transfer = [], timeout = COMMAND_TIMEOUT_MS) {
    const node = this._node;
    if (!node) return Promise.reject(new Error('The preview AudioWorkletNode has not been created.'));

    const requestId = this._nextRequestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(requestId);
        reject(new Error(`${type} timed out waiting for the Surge AudioWorklet.`));
      }, timeout);
      this._pending.set(requestId, { resolve, reject, timer, operation: type });

      try {
        node.port.postMessage({ ...payload, type, requestId }, transfer);
      } catch (value) {
        clearTimeout(timer);
        this._pending.delete(requestId);
        reject(new Error(`Could not send ${type} to the preview worklet: ${asError(value).message}`));
      }
    });
  }

  _handlePortMessage(event) {
    const message = event.data;
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;

    if (message.type === 'PROGRESS') {
      if (!this._disposed && Number.isFinite(message.currentTime) && Number.isFinite(message.duration)) {
        this._emitProgress(Math.max(0, message.currentTime), Math.max(0, message.duration));
      }
      return;
    }

    const pending = this._pending.get(message.requestId);
    if (pending) {
      this._pending.delete(message.requestId);
      clearTimeout(pending.timer);
      if (message.type === 'ACK') {
        pending.resolve(message);
      } else if (message.type === 'ERROR') {
        pending.reject(new Error(message.message || `${pending.operation} failed in the preview worklet.`));
      }
      return;
    }

    if (message.type === 'ERROR') {
      this._handleFatalError(new Error(message.message || 'Unknown Surge AudioWorklet error.'));
    }
  }

  _handleFatalError(value) {
    const error = this._reportError(value, 'Surge preview error');
    this.patchLoaded = false;
    // A later init() must replace the failed processor instead of reusing it.
    this._initialized = false;
    this._rejectPending(error);
  }

  _reportError(value, prefix, updateState = true) {
    const cause = asError(value);
    const message = cause.message.startsWith(prefix) ? cause.message : `${prefix}: ${cause.message}`;
    const error = new Error(message);
    error.name = cause.name;
    if (!this._disposed && updateState) this._setState('error', message);
    return error;
  }

  _setState(state, message = '') {
    this.state = state;
    this.dispatchEvent(new CustomEvent('statechange', { detail: { state, message } }));
  }

  _emitProgress(currentTime, duration) {
    this.dispatchEvent(new CustomEvent('progress', { detail: { currentTime, duration } }));
  }

  _throwIfDisposed() {
    if (this._disposed) throw abortError();
  }

  _rejectPending(value) {
    const error = asError(value);
    for (const pending of this._pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this._pending.clear();
  }

  async _closeAudio() {
    this._initialized = false;
    this._abortController?.abort();
    this._abortController = null;
    this._rejectPending(abortError());

    const node = this._node;
    const context = this._context;
    this._node = null;
    this._context = null;

    if (node) {
      node.port.onmessage = null;
      node.port.onmessageerror = null;
      node.onprocessorerror = null;
      try {
        node.port.close();
        node.disconnect();
      } catch {
        // Nodes may already be disconnected after a processor failure.
      }
    }

    if (context && context.state !== 'closed') {
      try {
        await context.close();
      } catch {
        // Cleanup is best-effort; the original initialization error is more useful.
      }
    }
  }
}

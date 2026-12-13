# Surge XT bit-accurate preview setup

The preview uses Surge XT's own C++ DSP in an `AudioWorklet`; it does **not** contain a fallback synthesizer.

**Build and real-audio verification are working.** The engine was compiled from Surge XT 1.3.0 (`20a8e16`) with Emscripten 3.1.64. Generated FXP files load under both Node and Chromium, all six built-in MIDI patterns produce non-silent PCM, and hot-swap/Stop pass in Playwright Chromium 160. The complete app UI has also reached **Surge DSP live** with measurable audio from a generated preset.

## Generated files

`./scripts/build-preview.sh` produces these files in `wasm/` by default:

| File | Approximate size | Runtime role |
| --- | ---: | --- |
| `surge.js` | 171 KB | Original modularized Emscripten glue, retained for inspection/debugging. |
| `surge.wasm` | 6.5 MB | Surge DSP, fetched and compiled with `WebAssembly.compile` on the main thread. |
| `surge.data` | 8.1 MB | Selected Surge resources mounted at `/usr/share/surge-xt`. |
| `surge-worklet.js` | 189 KB | `surge.js` plus `js/surge-worklet.js`; passed to `audioWorklet.addModule`. |

These are build outputs and are gitignored. A fresh checkout or deployment must build or copy them. Generation and FXP export still work when they are absent, but Play displays an explicit preview-unavailable message.

### Resource selection

The initial full Surge resource package was 366 MB, mostly factory/third-party presets and optional third-party wavetables. The preview package instead includes only:

- `resources/surge-shared` (configuration and the default window wavetable);
- `resources/data/wavetables`;
- `resources/data/tuning_library`;
- `resources/data/fx_presets`;
- `resources/data/modulator_presets`.

It intentionally omits `patches_factory`, `patches_3rdparty`, `wavetables_3rdparty`, and UI skins. The generator does not emit patches that require third-party wavetable files. If you need those for another use case, add the appropriate `--preload-file` mapping in `native/CMakeLists.txt`, accepting the larger download.

## Runtime architecture

1. The main thread lazily creates `AudioContext`, fetches `surge.wasm` and `surge.data`, and compiles the Wasm module.
2. `audioWorklet.addModule` loads the combined glue/processor file. Initialization and compilation have explicit timeouts so an embedded browser cannot leave the UI loading forever.
3. The worklet receives the compiled `WebAssembly.Module`, resource bytes, and a main-thread-generated random seed.
4. An explicit `instantiateWasm` callback instantiates the transferred module. This is required because the Emscripten 3.1.64 loader does not honor a plain `wasmModule` option and otherwise attempts unavailable shell file reads.
5. `getPreloadedPackage` supplies resource bytes to Emscripten's file packager, avoiding `fetch`, XHR, `read()`, and `readAsync()` in `AudioWorkletGlobalScope`.
6. A small performance-clock polyfill and a seeded local entropy provider cover APIs not consistently available in AudioWorklets. The entropy is for musical randomness only, never secrets.
7. The processor renders 128-frame Web Audio quanta as four native 32-frame Surge blocks. MIDI clips use integer sample positions and are consumed at Surge's native control boundaries without firing events early.

Emscripten uses its `shell` environment rather than `worker`: AudioWorklets do not reliably provide worker globals such as `self` and `importScripts`.

## Prerequisites

The verified configuration is:

- Emscripten **3.1.64**;
- CMake **4.5.1** (other reasonably current versions may work);
- Ninja;
- Surge XT **1.3.0**, including submodules;
- a current standalone Chrome/Chromium for browser playback.

Example local setup:

```sh
# Emscripten
 git clone --depth 1 https://github.com/emscripten-core/emsdk.git /path/to/emsdk
 /path/to/emsdk/emsdk install 3.1.64
 /path/to/emsdk/emsdk activate 3.1.64
 source /path/to/emsdk/emsdk_env.sh

# CMake, if not already installed (local Python environment; no system package change)
 python3 -m venv /path/to/cmake-env
 /path/to/cmake-env/bin/pip install cmake
 export PATH="/path/to/cmake-env/bin:$PATH"

# Surge source
 git clone --depth 1 --branch release_xt_1.3.0 \
   --recurse-submodules --shallow-submodules \
   https://github.com/surge-synthesizer/surge.git /path/to/surge
```

The annotated release tag may check out commit `20a8e16`; that is the verified source. Pin and record any different source/toolchain versions you use.

## Build everything

Activate Emscripten and put CMake/Ninja on `PATH`, then run:

```sh
SURGE_SOURCE=/path/to/surge ./scripts/build-preview.sh
```

The command:

1. applies the two included compatibility patch sets if they are not already applied;
2. configures a DSP-only build on the first run;
3. builds `surge-common` and the preview bridge with Surge's transitive CMake dependencies;
4. creates the combined worklet;
5. installs all four runtime files in `wasm/`.

Subsequent builds are incremental and reuse the existing configuration. Set `SURGE_RECONFIGURE=1` after changing configuration inputs or when setting up a different build directory.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `SURGE_SOURCE` | `../surge` relative to this repository | Surge source checkout. |
| `SURGE_BUILD_DIR` | `$SURGE_SOURCE/build-wasm` | Emscripten Surge build tree. |
| `OUTPUT_ROOT` | `./wasm` in this repository | Installed runtime asset directory. |
| `BUILD_JOBS` | `4` | Parallel compile jobs; increase cautiously on memory-limited systems. |
| `SURGE_RECONFIGURE` | `0` | Set to `1` to rerun `emcmake`/configuration explicitly. |

### Included source patches

- `native/surge-xt-1.3.0-wasm.patch`
  - permits Emscripten's 32-bit Wasm target;
  - registers the optional native preview target;
  - disables Linux-only `execinfo.h` backtraces for Emscripten;
  - removes the GNU-only `-Wl,--no-undefined` flag for `wasm-ld`.
- `native/surge-juce-8ac8b3e-wasm.patch`
  - supplies neutral thread priorities for `JUCE_WASM`, matching JUCE's Linux fallback.

The native target is defined in `native/CMakeLists.txt`. Linking through Surge's own CMake target avoids maintaining a fragile manual list of static libraries.

## Serve and run

Serve the **repository root**, not just `index.html`, so `js/` and `wasm/` retain their relative paths:

```sh
python3 -m http.server 8080
```

Open `http://localhost:8080/`. `file://` URLs will not work. AudioWorklet requires a secure context: use localhost for development or HTTPS in production. Explicit byte compilation avoids relying on `compileStreaming` MIME handling, although `application/wasm` is still recommended.

`SurgePreviewEngine` defaults to:

```js
new SurgePreviewEngine({
  assetBase: './wasm/',
  workletUrl: './wasm/surge-worklet.js',
});
```

Set both values if `OUTPUT_ROOT` is deployed elsewhere. `loadPatch(Uint8Array)` lazily initializes the engine and can hot-swap a patch. `play(patternId)` should be invoked from a user click/key action so the browser can resume the `AudioContext`. Patterns loop by default. Call `stop()` for immediate silence and schedule reset, and `await dispose()` when permanently tearing down the UI.

Built-in IDs are `chords`, `arpeggio`, `bass`, `lead`, `keys`, and `pluck`.

## FXP input contract

The loader accepts either:

- a complete Surge FXP (`CcnK`, `FPCh`, `cjs3`) whose big-endian chunk length at byte 56 exactly describes the payload after the 60-byte outer header; or
- a raw Surge patch chunk beginning with `sub3`.

For full FXP input, the bridge validates the container and calls `SurgeSynthesizer::loadRaw(data + 60, chunkSize, false)`. The `sub3` header contains a little-endian XML length and six little-endian embedded-wavetable lengths; truncated XML or wavetable payloads are rejected. Passing the outer 60-byte header directly to `loadRaw` is incorrect.

A successful `patchload` event means the native bridge accepted the patch structure and completed its load call. The browser tests additionally measure non-silent PCM; they do not substitute for listening to and comparing patches with desktop Surge XT.

## Verification

Unit and native tests:

```sh
npm test
npm run check
npm run test:native
```

`test:native` performs actual Surge initialization, FXP loading, MIDI input, and stereo PCM rendering under Node. A passing run prints peak and RMS values and asserts that they are finite and non-silent.

Real-audio browser tests:

```sh
npm install
npx playwright install chromium
python3 -m http.server 4173  # leave running in another terminal
npm run test:browser
```

`npm run test:browser` verifies all six patterns, hot-swap, Stop, the complete app flow, all three validation-repair strategies, API-key persistence/opt-out/clear behavior, model-default/full-settings reset behavior, and Saved Sound Briefs/Presets loading, playback swapping, individual deletion, and JSON export/import round trips with mocked OpenRouter responses. It measures actual PCM rather than merely checking engine state, including an immediate-output assertion within 150 ms with Reverb 2 enabled. Set `PREVIEW_TEST_URL` if using another server address.

For manual listening, open `http://localhost:4173/tests/preview-smoke.html`. It generates a local FXP without making an API request and exposes playback and hot-swap controls.

Verified results include:

- native Node rendering at 48 kHz: approximately 0.212 peak / 0.080 RMS for the Init Saw smoke patch;
- non-silent output from all six browser patterns;
- `Browser Test Pad` in the real app reaching **Surge DSP live** with measurable PCM and download enabled;
- no browser console errors in the final runs.

Desktop Surge/browser sound parity and live OpenRouter generation remain separate verification tasks.

## Troubleshooting

- **HTTP 404 for a Wasm/data/worklet file:** build the assets and serve the repository root; check `assetBase` and `workletUrl`.
- **`createSurgeModule` is missing:** the worklet was not concatenated in glue-then-processor order.
- **`read is not defined` or `readAsync` failure:** use the included `instantiateWasm` callback and buffer-only resource loading; do not remove them.
- **`initRandomDevice` abort:** the AudioWorklet lacks Web Crypto; use the included main-thread-seeded entropy provider.
- **Surge initialization fails:** verify `resources/surge-shared` and the selected resource directories were preloaded at `/usr/share/surge-xt`, and that source/core/resources come from the same release.
- **Patch is rejected:** validate the 60-byte FXP header, byte-56 big-endian payload length, `sub3` header, and little-endian internal lengths.
- **Patch configure/apply mismatch:** the included patches currently target Surge XT 1.3.0 and its pinned JUCE commit. Use that release or port the patches deliberately.
- **AudioWorklet module loading times out:** use a current standalone browser. Some embedded browser shells can leave `addModule` pending even for a trivial processor; the app now reports this instead of waiting forever. The successful verification used standalone Playwright Chromium 160.
- **Audio remains blocked:** invoke `play()` directly from a user gesture and check browser AudioWorklet/Wasm SIMD support.

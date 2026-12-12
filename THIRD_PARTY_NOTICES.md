# Third-party notices

Surge XT Preset Studio is an independent project and is not affiliated with or endorsed by the Surge Synth Team.

## Surge XT

The optional audio preview contains the Surge XT synthesizer engine and selected runtime resources.

- **Upstream project:** [Surge XT](https://surge-synthesizer.github.io/)
- **Source repository:** <https://github.com/surge-synthesizer/surge>
- **Version used:** Surge XT 1.3.0, commit `20a8e16ab5cf2e92d718c16d42965622a9eb7db4`
- **Source tag:** `release_xt_1.3.0`
- **License:** GNU General Public License, version 3 or (at your option) any later version

The applicable license text is published alongside the site as `SURGE_XT_LICENSE.txt` and is also available in the [upstream repository](https://github.com/surge-synthesizer/surge/blob/release_xt_1.3.0/LICENSE).

### Preview-specific source changes

The WebAssembly build applies small compatibility changes for the headless AudioWorklet target. They are preserved in this application's source repository:

- `native/surge-xt-1.3.0-wasm.patch`
- `native/surge-juce-8ac8b3e-wasm.patch`
- `native/CMakeLists.txt`
- `native/surge_wasm.cpp`
- `scripts/build-preview.sh`
- `scripts/configure-surge-wasm.sh`

The generated `site-manifest.json` identifies the exact application commit, Surge commit, Emscripten version, and build time used for each deployment. Use that information with the application source repository to obtain the corresponding application and preview-bridge source. The original Surge source and its submodule licenses are available from the upstream repository and its linked submodules.

### Embedded factory patch

The complete **Init Saw** factory template embedded in `js/base-patch.js` originates from the Surge Synth Team's factory templates. Its original metadata identifies the license as CC0. Generated presets preserve attribution in their metadata.

### Emscripten

The preview is compiled with [Emscripten](https://emscripten.org/), version 3.1.64. Emscripten and its bundled toolchains retain their respective licenses.

### Fonts

The interface optionally loads **DM Mono**, **Instrument Serif**, and **Manrope** from Google Fonts. These fonts are distributed under their respective open font licenses. No font files are bundled by the application.

All other third-party components used by the Surge XT build remain subject to their respective authors' licenses, available in the corresponding Surge source submodules.

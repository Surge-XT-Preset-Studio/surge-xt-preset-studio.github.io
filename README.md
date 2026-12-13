# Surge XT Preset Studio

A dependency-free, browser-based AI preset generator for [Surge XT](https://surge-synthesizer.github.io/). Describe an instrument and its sound in plain language, choose an OpenRouter model, validate the resulting patch, audition it with Surge's actual DSP (when the optional Wasm engine is installed), and download a native `.fxp` file.

Built with vanilla HTML, CSS, and JavaScript. No framework, build step, backend, tracking, or runtime package dependencies.

## Quick start

Serve the repository root over HTTP; ES modules and AudioWorklet do not work from `file://` URLs.

```sh
npm start
# or
python3 -m http.server 8080
```

Open **http://localhost:8080**. For a deployed site, use HTTPS.

The **About** dialog shows the application name, creator Nicholas GIrga, repository and personal links, and the build version. Local development shows `dev`; CI Pages builds inject the application’s short git hash and full-hash tooltip.

## Static deployment

GitHub Actions and GitLab CI configurations are included to build the Surge preview assets and deploy the static site to **GitHub Pages** or **GitLab Pages**. See **[DEPLOYMENT.md](./DEPLOYMENT.md)** for setup, artifact contents, and runtime requirements.

## Generate a preset

1. Open **Settings** and paste your own [OpenRouter API key](https://openrouter.ai/keys). It is saved on this device by default; use the tab-only option or **Clear saved key** if preferred. If no key is saved, a setup banner explains how to create a free account and try `openrouter/free` without paid credits, while noting that free models may be less capable and more error-prone than paid models.
2. Choose a suggested model, refresh the live model list, or enter any text-capable OpenRouter model ID. **Claude Sonnet 4.5** is the default; **Use default** restores it after you choose another model.
3. Describe exactly what you want: instrument family, attack, decay, timbre, movement, stereo character, effects, and playing response. Select an example if you want a starting point.
4. Optionally select a category and design character. **View prompt** shows the complete system guide and packaged user message before anything is sent.
5. Press **Generate preset** (or Ctrl/Cmd+Enter). The app checks the model's response, builds a complete patch, verifies the XML and binary container, and enables download.
6. Choose a MIDI phrase and **Play preview**, or download the `.fxp` directly and load it into Surge XT.

OpenRouter model usage is billed by OpenRouter/the model provider under your own account. A failed generation leaves your previous preset intact.

### API-key and privacy behavior

- The API key is saved **unencrypted in this browser's `localStorage` by default**, so it survives reloads. Disable **Save API key on this device** to use memory-only/tab-only mode instead. **Clear saved key** removes it from memory and local storage.
- Generation requests go directly from your browser to `https://openrouter.ai/api/v1/chat/completions`. The key is never included in a patch or sent to an app server.
- Model, auto-preview, and key-storage preferences are saved locally. Sound descriptions and preset edits are saved only when you explicitly choose **Save brief** or **Save preset**.
- **Clear all settings** asks for confirmation, removes the app-owned local-storage entry, aborts active generation, and restores Claude Sonnet 4.5 and default preferences. Your current preset and description are preserved.
- Anyone or any script with access to this browser profile/origin may be able to read a locally stored key. Avoid saving it on shared devices.
- Preset generation, validation, XML serialization, FXP packaging, and download all happen locally in your browser.
- Google Fonts is used for the interface typography; the app otherwise makes no third-party requests until you use OpenRouter or follow an external link.

## Why the AI returns edits instead of XML

A typical Surge patch contains over 30 KB of XML and hundreds of parameters. Asking a language model to recreate it is slow and fragile. Preset Studio instead embeds the complete Surge Synth Team **Init Saw** factory template (streaming revision 22, 558 parameters, CC0 metadata preserved) and asks for constrained JSON edits.

```json
{
  "name": "Velvet Current",
  "category": "Leads",
  "comment": "A rounded mono lead with gentle vibrato and a dark echo.",
  "previewPattern": "lead",
  "parameters": [
    { "name": "a_osc1_type", "value": 0 },
    { "name": "a_env1_attack", "value": -6 },
    { "name": "a_lfo0_rate", "value": -1 },
    {
      "name": "a_filter1_cutoff",
      "value": 30,
      "modulations": [{ "source": "lfo1", "depth": 4 }]
    }
  ]
}
```

The model guide includes Surge's internal value conventions, oscillators, filters, envelopes, effects slots, and modulation source IDs. Note that Surge LFO storage names are zero-based: visible **LFO 1** uses `a_lfo0_*`, while **Scene LFO 1** uses `a_lfo6_*`.

Validation includes:

- JSON extraction and payload-size limits;
- metadata, category, preview pattern, and 4–180 unique edits;
- known parameter storage names and integer/float types;
- finite numbers, safe output gain, mixer ranges, and modulation limits;
- valid modulation source mapping and explicit FX-slot types;
- XML re-parsing and per-edit round-trip checks;
- strict outer FXP and inner `sub3` length validation.

A **Valid FXP** badge means the generated structure passed these checks. A successful native engine load is shown separately as **Patch loaded** in the preview console. Structural validation alone is not represented as proof that desktop Surge or the audio engine accepted the patch.

### Hard limits and one-click AI repair

The prompt and validator share explicit supported oscillator/filter/effect choices, boolean and enum constraints, envelope/LFO ranges, mixer limits, and Classic oscillator ranges. The prompt also forbids invented UI-style parameter aliases and tells the model to omit anything it does not understand. Validation collects all invalid operations in one pass rather than hiding later errors behind the first failure.

Each storage name may appear **at most once** in the response. The model must merge the final value, flags, and all modulation routings into one operation, use one `fxN_type` per slot, and perform a duplicate-name scan before returning. The validator remains strict rather than silently choosing first-wins or last-wins values.

Effects follow a **dry-signal-first** policy: normal instruments must produce audible dry content on the first note. Delay and Reverb 1/2 mix are capped at 0.45, with short pre-delay and bounded feedback. Delay mix is `p10`, Reverb 1/2 mix is `p9`, Chorus mix is `p6`, and Flanger mix is `p10`; reserved FX parameters are rejected instead of creating useless edits. The prompt includes a canonical source → filter → envelope → modulation → effects structure and complete validated lead, keys, and pluck examples with conservative effects.

If the model returns JSON that fails validation, the error panel offers three repair strategies:

- **Repair with AI** — preserve valid edits and the original sound-design intent while correcting every reported issue.
- **Drop invalid edits** — conservatively remove only offending edits and dependent modulation, keeping everything else intact.
- **Simplify & repair** — generate a simpler valid patch with 12–35 understandable edits.

**Review correction** shows the exact repair prompt before it is sent. Repair requests include the original brief, offending JSON, and all validator messages; use a lower temperature; and are capped at three attempts per candidate. Every repaired response must pass the same validation and binary packaging before it can replace the current preset. A failed generation or repair leaves the last valid preset untouched.

## Saved sound briefs and presets

**Saved Sound Briefs** preserve a sound description, instrument family, and design character so you can reuse a starting point while generating different sounds. Use **Save brief**, provide a custom name and optional description, then open **Saved briefs** to load or delete individual entries.

**Saved Presets** preserve the validated AI parameter edits for a generated preset. Use the bookmark beside Download, provide a custom name and optional description, then open **Library** to:

- **Click or keyboard-activate a saved item** to load it into the normal preview/download state—no separate Load button is needed
- Use the main preview transport to play and swap between saved sounds while auditioning
- Use **Download** on any saved preset card for a quick, validated `.fxp` download using your custom saved name, without changing the currently loaded preset or interrupting playback
- Delete saved items individually

Saved briefs and presets persist in this browser's local storage. They are not uploaded to OpenRouter or any app server. **Clear all settings** also removes both saved collections after confirmation.

Use **Export library** to download a versioned JSON file containing all Saved Sound Briefs and Saved Presets. **Import library** validates and merges that file on another browser or device while preserving existing items and skipping duplicate IDs. The file contains no API key or connection preferences. Imports are capped at 5 MB and use the same parameter validation as newly saved items.

## Native Surge FXP format

The serializer matches the supplied factory exports and Surge's `savePatchToPath` behavior, rather than writing XML directly after a simplified 60-byte header.

| Offset | Data |
| --- | --- |
| 0 | `CcnK` chunk magic |
| 4 | Big-endian outer byte size (`0`, matching Surge factory exports) |
| 8 | `FPCh` chunk-preset magic |
| 12 | Big-endian FXP version (`1`) |
| 16 | `cjs3` Surge VST2 plugin ID |
| 20 | Big-endian plugin version (`1`) |
| 24 | Big-endian program count (`1`) |
| 28 | 28-byte, zero-padded UTF-8 program name (truncated on codepoint boundaries) |
| 56 | Big-endian Surge chunk size (`32 + XML + wavetable data`) |
| 60 | `sub3` Surge patch-chunk magic |
| 64 | Little-endian UTF-8 XML byte length |
| 68 | Six little-endian wavetable lengths (zero for generated patches) |
| 92 | Complete UTF-8 `<patch revision="22">` XML document |

The app can also download the readable XML for inspection. Use a matching/current Surge XT release; older synthesizer versions may not understand every revision-22 oscillator or effect.

## Audio preview

**The Surge engine has been compiled and verified with real audio in Chromium.** The generated artifacts live in `wasm/` but are gitignored because they are large build outputs; a fresh checkout or deployment must build or copy them. Generation and FXP export work without them. If you press Play before they are installed, the interface explains the situation and keeps download available. There is deliberately no fallback synthesizer that could misrepresent the sound.

The preview implementation includes:

- lazy `AudioContext` and `AudioWorklet` initialization;
- main-thread fetching and compilation of `surge.wasm`;
- preloaded Surge factory resources from `surge.data`;
- a native C++ bridge that passes the `sub3` chunk at FXP byte 60 to `SurgeSynthesizer::loadRaw`;
- stereo rendering in Surge-native 32-frame blocks;
- sample-indexed MIDI clips consumed at native control boundaries without firing events early;
- chords, arpeggio, bass, lead, keys, and pluck patterns;
- looping, hot-swap, immediate stop/all-notes-off, progress events, and cleanup.

See **[PREVIEW_SETUP.md](./PREVIEW_SETUP.md)** for prerequisites, the reproducible build wrapper, deployment paths, and troubleshooting. In short:

```sh
# Requires Emscripten 3.1.64, CMake, Ninja, and a Surge XT 1.3.0 checkout.
# The script applies the included compatibility patches and builds the DSP core too.
SURGE_SOURCE=/path/to/surge ./scripts/build-preview.sh
```

That creates `wasm/surge.js`, `wasm/surge.wasm` (about 6.5 MB), `wasm/surge.data` (about 8.1 MB), and the combined `wasm/surge-worklet.js`. The build is verified with Surge XT 1.3.0 (`20a8e16`) and Emscripten 3.1.64. Actual FXP loading, non-silent PCM, all six patterns, hot-swap, and Stop have passed in Playwright Chromium 160. Desktop Surge/browser parity and live OpenRouter requests remain separate verification steps.

## Tests and verification

```sh
npm test             # Unit tests using Node's built-in runner
npm run check        # JavaScript syntax checks
npm run test:native  # Actual Surge Wasm init, FXP load, MIDI, and PCM under Node

# Optional real-audio browser checks (development-only dependency):
npm install
npx playwright install chromium
python3 -m http.server 4173  # keep running in another terminal
npm run test:browser
```

`PREVIEW_TEST_URL` can point the browser tests at another local server URL. `tests/preview-smoke.html` is also an interactive, non-API audio test page.

The suite covers FXP headers and round trips, UTF-8 names, corrupt lengths, response extraction, schema/safety validation, prompt construction, OpenRouter responses/errors, and MIDI clip scheduling.

Browser verification performed for this implementation:

- Chromium load with no application console errors;
- mocked end-to-end OpenRouter response → DOM XML build → validation → FXP → download;
- actual Surge XT Wasm initialization and generated FXP acceptance under Node and Chromium;
- non-silent PCM from chords, arpeggio, bass, lead, keys, and pluck, plus hot-swap and Stop;
- the real app's generated `Browser Test Pad` reaching **Surge DSP live** with measurable audio;
- independent parsing of the browser-downloaded FXP and its metadata, effects, and modulation;
- settings-to-generation resume and unavailable-preview behavior;
- API-key persistence across reloads, generation with a saved key, tab-only opt-out, and clear-saved-key behavior;
- 390 px and 320 px responsive layouts with no horizontal overflow;
- Lighthouse: **100 accessibility / 100 best practices / 100 SEO** after a cache-bypassing reload.

`tests/mobile-harness.html` provides a same-origin 390 × 844 iframe for manually checking the mobile layout while the local server is running.

The implementation checklist used during development is intentionally excluded from the production artifact.

## Source code, pull requests, and issues

The source code is hosted on both platforms:

- [GitLab repository](https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io)
- [GitHub repository](https://github.com/Surge-XT-Preset-Studio/surge-xt-preset-studio.github.io)

Pull requests are welcome on **both GitLab and GitHub**. Choose the platform that works best for you; the same contribution guidelines apply to each.

**Issue tracking is handled exclusively on GitLab**, including for users of the GitHub deployment. Please use the [GitLab issue tracker to report an issue](https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io/-/work_items/new?type=Issue&initialCreationContext=list-route). The **Report an Issue** link in the app footer uses this same URL on every deployment.

## Project layout

```text
index.html                  Accessible application shell and dialogs
styles.css                  Responsive visual design and reduced-motion states
js/app.js                   UI state and end-to-end workflow
js/prompt.js                Surge sound-design guide, examples, model suggestions
js/openrouter.js            Direct API requests, model discovery, timeout/cancel
js/base-patch.js            Embedded CC0 factory Init Saw XML
js/preset.js                AI schema validation and XML patch builder
js/parameter-rules.js       Shared enum, range, oscillator, and FX limits
js/repair.js                Inspectable one-click validation-repair prompts
js/fxp.js                   Native FXP serializer/parser
js/preview-engine.js        Main-thread audio host
js/preview-patterns.js      Built-in MIDI clips and sample-frame compiler
js/surge-worklet.js         AudioWorklet processor (combined with Wasm glue)
native/surge_wasm.cpp       Surge C ABI and correct FXP/sub3 loader
scripts/build-preview.sh    External Emscripten asset build wrapper
```

Surge XT is open-source software developed by the Surge Synth Team. This independent tool is not affiliated with or endorsed by the team.

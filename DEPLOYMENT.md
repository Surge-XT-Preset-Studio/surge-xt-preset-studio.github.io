# Static deployment to GitHub Pages and GitLab Pages

Surge XT Preset Studio is a static browser application. Both pipelines build the real Surge XT audio-preview engine, run checks, and publish the production site. No application server or repository secrets are required.

## What CI builds

`./scripts/build-pages.sh` performs the complete build:

1. Runs all unit and JavaScript syntax tests.
2. Installs/activates **Emscripten 3.1.64** if it is not already available.
3. Checks out **Surge XT 1.3.0** with submodules if needed.
4. Applies the included compatibility patches and builds the Surge DSP core and preview bridge.
5. Runs the native Surge smoke test: FXP loading, MIDI input, and non-silent stereo PCM rendering.
6. Creates a clean `public/` directory.

The first build downloads and compiles the complete DSP engine and can take 15–30 minutes depending on the runner. Subsequent local builds are incremental. GitHub's job timeout is 45 minutes; GitLab's is one hour.

### Production contents

The Pages artifact contains only:

- `index.html` and `styles.css`
- `js/`
- `wasm/` (all four generated preview assets)
- `README.md`, `PREVIEW_SETUP.md`, `DEPLOYMENT.md`, and `THIRD_PARTY_NOTICES.md`
- `SURGE_XT_LICENSE.txt`
- `site-manifest.json` with application/Surge commits, Emscripten version, and build time
- an About modal whose displayed version is populated from the same application git hash used by the manifest
- `.nojekyll`

Tests, `.examples`, `node_modules`, Surge's source/build trees, local credentials, and other development files are not published. The `public/` directory is generated and should not be committed.

## GitHub Pages

The workflow is `.github/workflows/pages.yml`.

### Enable it

1. Push the repository to GitHub with `main` as the default branch.
2. In **Settings → Pages**, under **Build and deployment**, select **GitHub Actions** as the source.
3. Run the **Build and deploy GitHub Pages** workflow, or push to `main`.

The workflow has two jobs:

- **Test and build production site** checks out the app, installs CMake/Ninja/Node 22, builds and tests the site, and uploads `public/`.
- **Deploy to GitHub Pages** publishes that artifact with `actions/deploy-pages` and returns the Pages URL.

It runs automatically on `main` and manually with **Run workflow**. The job has the minimum required `pages: write` and `id-token: write` deployment permissions. If your repository uses a protected `github-pages` environment, approve the deployment when prompted.

A `.nojekyll` file is included, so Jekyll processing is not required. The workflow also sets `SOURCE_CODE_URL` so the footer's **Source Code** link points to the GitHub repository; GitLab deployments use the default GitLab repository link.

## GitLab Pages

The pipeline is `.gitlab-ci.yml`.

1. Push the repository to GitLab.
2. Open **Build → Pipelines** and run the `pages` job if it did not start automatically.
3. After the job succeeds, GitLab serves the `public/` artifact through Pages.

The job uses the `node:22-bookworm` image, installs CMake and Ninja, and runs the same shared build as GitHub. It publishes automatically when `$CI_COMMIT_BRANCH` is the default branch and can also be started manually on other branches. Artifacts expire after one week, but the deployed site remains available.

No separate `pages:publish` job or server runtime is required. `resource_group: pages` prevents concurrent deployments from racing each other.

## Run the production build locally

Install Git, CMake, Ninja, and Node 22+, then choose paths for the toolchain and Surge checkout:

```bash
export EMSDK_HOME=/tmp/surge-build/emsdk
export SURGE_SOURCE=/tmp/surge-build/surge
export PUBLISH_DIR="$PWD/public"
./scripts/build-pages.sh
```

To serve the exact artifact:

```bash
python3 -m http.server 8080 --directory public
```

Open `http://localhost:8080`. Test generation, FXP download, and actual audio preview before deploying. For the complete interactive Playwright checks, see `PREVIEW_SETUP.md`.

## Runtime requirements and privacy

- HTTPS is required for AudioWorklet in production; localhost is allowed for development.
- The relative asset paths work on user/organization sites and project subpaths.
- The engine is single-threaded and does not require COOP/COEP headers or `SharedArrayBuffer`.
- `application/wasm` is recommended for `.wasm`, although the app explicitly compiles bytes rather than relying on `compileStreaming`.
- Deploy `surge.js`, `surge.wasm`, `surge.data`, and `surge-worklet.js` together. Do not mix files from different builds.
- Users enter their own OpenRouter keys in the browser. Do not add API keys to CI secrets, the repository, or the Pages artifact. Locally stored keys remain scoped to the deployed site's origin.
- The preview contains Surge XT's GPL-licensed engine. The artifact includes its license, source/version details, and preview-specific patch references in `THIRD_PARTY_NOTICES.md`.

## Troubleshooting

**The site works but Preview says the engine is unavailable**  
Verify that `wasm/surge.wasm`, `wasm/surge.data`, and `wasm/surge-worklet.js` are present in the deployed artifact and return binary/JavaScript rather than an HTML 404 page.

**A build fails while applying Surge patches**  
The included patches target Surge XT 1.3.0 and its pinned JUCE commit. Keep the shared checkout pinned, or port the patches deliberately to a different release.

**The job times out or runs out of memory**  
Keep `BUILD_JOBS=4` or lower it, for example `BUILD_JOBS=2 ./scripts/build-pages.sh`. Large first builds may need a larger runner or more time.

**An updated engine appears stale**  
Redeploy all four assets together and hard-refresh once. Consider adding a version query to the preview asset URLs for long-lived CDN caching.

**Play works locally but not in an embedded browser**  
Use a current standalone Chrome, Firefox, or Safari with AudioWorklet and Wasm SIMD support. The application times out and reports unavailable preview rather than substituting a different synthesizer.

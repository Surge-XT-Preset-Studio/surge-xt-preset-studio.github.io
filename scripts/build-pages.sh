#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
PUBLISH_DIR="${PUBLISH_DIR:-${PROJECT_ROOT}/public}"

if [[ -z "${PUBLISH_DIR}" || "${PUBLISH_DIR}" == "/" || "${PUBLISH_DIR}" == "${PROJECT_ROOT}" ]]; then
  echo "error: refusing to clean unsafe PUBLISH_DIR '${PUBLISH_DIR}'." >&2
  exit 1
fi

cd "${PROJECT_ROOT}"
npm test
npm run check

# Installs/activates the pinned Emscripten SDK and checks out Surge XT 1.3.0
# when they are not already present, then builds and installs the Wasm assets.
# Source the setup so the activated Emscripten environment remains available to
# this shell and the subsequent build scripts.
source "${PROJECT_ROOT}/scripts/ci/prepare-preview.sh"
"${PROJECT_ROOT}/scripts/build-preview.sh"
npm run test:native

rm -rf -- "${PUBLISH_DIR}"
mkdir -p -- "${PUBLISH_DIR}"
# Copy only required files that are present in source control. Do not add
# gitignored planning documents such as IMPLEMENTATION_CHECKLIST.md here.
REQUIRED_SITE_FILES=(
  index.html
  styles.css
  README.md
  PREVIEW_SETUP.md
  DEPLOYMENT.md
  THIRD_PARTY_NOTICES.md
)
for required_file in "${REQUIRED_SITE_FILES[@]}"; do
  if [[ ! -f "${PROJECT_ROOT}/${required_file}" ]]; then
    echo "error: required production file is missing: ${PROJECT_ROOT}/${required_file}" >&2
    exit 1
  fi
  cp -- "${PROJECT_ROOT}/${required_file}" "${PUBLISH_DIR}/"
done
cp -R -- "${PROJECT_ROOT}/js" "${PROJECT_ROOT}/wasm" "${PUBLISH_DIR}/"

# GitLab is the default source link; GitHub Actions supplies its repository URL.
SOURCE_CODE_URL="${SOURCE_CODE_URL:-https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io}"
if [[ "${SOURCE_CODE_URL}" != https://* ]]; then
  echo "error: SOURCE_CODE_URL must be an HTTPS URL." >&2
  exit 1
fi
SOURCE_CODE_URL="${SOURCE_CODE_URL}" node - "${PUBLISH_DIR}" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.argv[2], 'index.html');
const gitlab = 'https://gitlab.com/surge-xt-preset-studio/surge-xt-preset-studio.gitlab.io';
const html = fs.readFileSync(file, 'utf8');
if (!html.includes(gitlab)) throw new Error('Default source-code URL was not found in index.html');
fs.writeFileSync(file, html.replaceAll(`href="${gitlab}"`, `href="${process.env.SOURCE_CODE_URL}"`));
JS

cp -- "${SURGE_SOURCE}/LICENSE" "${PUBLISH_DIR}/SURGE_XT_LICENSE.txt"
: > "${PUBLISH_DIR}/.nojekyll"

APP_COMMIT="$(git -C "${PROJECT_ROOT}" rev-parse HEAD 2>/dev/null || printf 'local-build')"
APP_COMMIT="${APP_COMMIT}" node - "${PUBLISH_DIR}" <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.argv[2], 'index.html');
const commit = process.env.APP_COMMIT;
const version = commit === 'local-build' ? 'dev' : commit.slice(0, 12);
const title = commit === 'local-build' ? 'Local development build' : commit;
const html = fs.readFileSync(file, 'utf8');
const updated = html.replace(/<span id="about-version"[^>]*>[^<]*<\/span>/,
  `<span id="about-version" title="${title}">${version}</span>`);
if (updated === html && !html.includes(`title="${title}">${version}</span>`)) {
  throw new Error('About-version placeholder was not found in index.html');
}
fs.writeFileSync(file, updated);
JS

SURGE_COMMIT="$(git -C "${SURGE_SOURCE}" rev-parse HEAD)"
EMSCRIPTEN_VERSION="$(em++ --version | head -1)"
BUILD_TIME="$(date -u +'%Y-%m-%dT%H:%M:%SZ')" \
APP_COMMIT="${APP_COMMIT}" \
SURGE_COMMIT="${SURGE_COMMIT}" \
EMSCRIPTEN_VERSION="${EMSCRIPTEN_VERSION}" \
node -e 'console.log(JSON.stringify({application:process.env.APP_COMMIT,surge:process.env.SURGE_COMMIT,emscripten:process.env.EMSCRIPTEN_VERSION,builtAt:process.env.BUILD_TIME},null,2)+"\n")' \
  > "${PUBLISH_DIR}/site-manifest.json"

printf '\nProduction site written to %s\n' "${PUBLISH_DIR}"
find "${PUBLISH_DIR}" -maxdepth 2 -type f -printf '%P\n' | sort

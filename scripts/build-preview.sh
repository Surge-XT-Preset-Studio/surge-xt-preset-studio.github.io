#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
SURGE_SOURCE="${SURGE_SOURCE:-${PROJECT_ROOT}/../surge}"
SURGE_BUILD_DIR="${SURGE_BUILD_DIR:-${SURGE_SOURCE}/build-wasm}"
OUTPUT_ROOT="${OUTPUT_ROOT:-${PROJECT_ROOT}/wasm}"
BUILD_JOBS="${BUILD_JOBS:-4}"

if ! command -v em++ >/dev/null 2>&1 || ! command -v emcmake >/dev/null 2>&1; then
  cat >&2 <<'EOF'
error: em++/emcmake were not found on PATH.

Install and activate the pinned Emscripten SDK first, for example:
  git clone --depth 1 https://github.com/emscripten-core/emsdk.git /path/to/emsdk
  /path/to/emsdk/emsdk install 3.1.64
  /path/to/emsdk/emsdk activate 3.1.64
  source /path/to/emsdk/emsdk_env.sh

CMake and Ninja must also be available. No preview assets were generated.
EOF
  exit 1
fi
if ! command -v cmake >/dev/null 2>&1; then
  echo 'error: cmake was not found on PATH.' >&2
  exit 1
fi
if ! command -v ninja >/dev/null 2>&1; then
  echo 'error: ninja was not found on PATH.' >&2
  exit 1
fi

export SURGE_SOURCE SURGE_BUILD_DIR
if [[ ! -f "${SURGE_BUILD_DIR}/build.ninja" || "${SURGE_RECONFIGURE:-0}" == "1" ]]; then
  "${SCRIPT_DIR}/configure-surge-wasm.sh"
else
  printf 'Using existing configuration in %s (set SURGE_RECONFIGURE=1 to regenerate it).\n' "${SURGE_BUILD_DIR}"
fi

printf 'Surge commit: %s\n' "$(git -C "${SURGE_SOURCE}" rev-parse --short=12 HEAD)"
printf 'Emscripten:  %s\n' "$(em++ --version | head -1)"
printf 'Build jobs:  %s\n' "${BUILD_JOBS}"
cmake --build "${SURGE_BUILD_DIR}" --target surge-wasm-preview --parallel "${BUILD_JOBS}"

BUILT_WASM_DIR="${SURGE_BUILD_DIR}/wasm"
for artifact in surge.js surge.wasm surge.data; do
  if [[ ! -s "${BUILT_WASM_DIR}/${artifact}" ]]; then
    echo "error: expected build artifact is missing or empty: ${BUILT_WASM_DIR}/${artifact}" >&2
    exit 1
  fi
done

mkdir -p -- "${OUTPUT_ROOT}"
STAGING_DIR="$(mktemp -d "${OUTPUT_ROOT}/.preview-build.XXXXXX")"
trap 'rm -rf -- "${STAGING_DIR}"' EXIT
cp -- "${BUILT_WASM_DIR}/surge.js" "${BUILT_WASM_DIR}/surge.wasm" "${BUILT_WASM_DIR}/surge.data" "${STAGING_DIR}/"

{
  # AudioWorkletGlobalScope has no worker `self` or importScripts. Emscripten's
  # shell runtime works there; supply only a wall clock for non-audio utilities.
  printf '%s\n' 'if (typeof globalThis.performance === "undefined") globalThis.performance = {}; if (typeof globalThis.performance.now !== "function") globalThis.performance.now = () => Date.now();'
  cat "${STAGING_DIR}/surge.js"
  printf '\n;\n'
  cat "${PROJECT_ROOT}/js/surge-worklet.js"
} > "${STAGING_DIR}/surge-worklet.js"

for artifact in surge.js surge.wasm surge.data surge-worklet.js; do
  mv -- "${STAGING_DIR}/${artifact}" "${OUTPUT_ROOT}/${artifact}"
done

cat <<EOF
Preview assets written to ${OUTPUT_ROOT}:
  surge.js             original modularized Emscripten glue
  surge.wasm           precompiled on the main thread at runtime
  surge.data           resources mounted at /usr/share/surge-xt
  surge-worklet.js     glue + AudioWorklet processor (loaded by addModule)

Serve the application over HTTPS or localhost. Open tests/preview-smoke.html
for a non-API real-audio validation harness.
EOF

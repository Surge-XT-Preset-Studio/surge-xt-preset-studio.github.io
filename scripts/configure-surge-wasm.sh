#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
SURGE_SOURCE="${SURGE_SOURCE:-${PROJECT_ROOT}/../surge}"
SURGE_BUILD_DIR="${SURGE_BUILD_DIR:-${SURGE_SOURCE}/build-wasm}"
PATCH_FILE="${PROJECT_ROOT}/native/surge-xt-1.3.0-wasm.patch"
JUCE_PATCH_FILE="${PROJECT_ROOT}/native/surge-juce-8ac8b3e-wasm.patch"

if ! command -v emcmake >/dev/null 2>&1 || ! command -v em++ >/dev/null 2>&1; then
  echo 'error: emcmake/em++ not found. Activate the pinned Emscripten SDK first.' >&2
  exit 1
fi
if ! command -v cmake >/dev/null 2>&1; then
  echo 'error: cmake not found on PATH.' >&2
  exit 1
fi
if [[ ! -f "${SURGE_SOURCE}/src/common/SurgeSynthesizer.h" ]]; then
  echo "error: Surge source not found at ${SURGE_SOURCE}" >&2
  exit 1
fi
if ! grep -q 'project(Surge VERSION 1.3.0' "${SURGE_SOURCE}/CMakeLists.txt"; then
  echo 'error: the included compatibility patch currently targets Surge XT 1.3.0.' >&2
  exit 1
fi

apply_wasm_patch() {
  local source_dir="$1"
  local patch_file="$2"
  local label="$3"
  if git -C "${source_dir}" apply --check "${patch_file}" >/dev/null 2>&1; then
    git -C "${source_dir}" apply "${patch_file}"
    echo "Applied ${label}."
  elif git -C "${source_dir}" apply --reverse --check "${patch_file}" >/dev/null 2>&1; then
    echo "${label} is already applied."
  else
    echo "error: ${label} does not match the source at ${source_dir}." >&2
    exit 1
  fi
}

apply_wasm_patch "${SURGE_SOURCE}" "${PATCH_FILE}" 'the Surge XT 1.3.0 WebAssembly compatibility patch'
apply_wasm_patch "${SURGE_SOURCE}/libs/JUCE" "${JUCE_PATCH_FILE}" 'the JUCE WebAssembly priority-table patch'

emcmake cmake -S "${SURGE_SOURCE}" -B "${SURGE_BUILD_DIR}" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY \
  -DCMAKE_C_FLAGS='-msimd128 -msse2' \
  -DCMAKE_CXX_FLAGS='-msimd128 -msse2 -fexceptions' \
  -DCMAKE_EXE_LINKER_FLAGS='-fexceptions' \
  -DSURGE_WASM_BRIDGE_DIR="${PROJECT_ROOT}/native" \
  -DSURGE_WASM_OUTPUT_DIR="${SURGE_BUILD_DIR}/wasm" \
  -DSURGE_SKIP_JUCE_FOR_RACK=ON \
  -DSURGE_SKIP_LUA=ON \
  -DSURGE_SKIP_ODDSOUND_MTS=ON \
  -DSURGE_SKIP_PIE_CHANGE=ON \
  -DSURGE_SKIP_STANDALONE=ON \
  -DSURGE_SKIP_VST3=ON \
  -DSURGE_BUILD_CLAP=OFF \
  -DSURGE_BUILD_TESTRUNNER=OFF \
  -DSURGE_BUILD_FX=OFF \
  -DSURGE_BUILD_XT=OFF \
  -DSURGE_COPY_TO_PRODUCTS=OFF \
  -DSURGE_RELIABLE_VERSION_INFO=OFF \
  -DENABLE_LTO=OFF \
  -DBUILD_TESTING=OFF

cat <<EOF
Surge Wasm build configured in ${SURGE_BUILD_DIR}
Build the preview with:
  cmake --build "${SURGE_BUILD_DIR}" --target surge-wasm-preview --parallel 4
EOF

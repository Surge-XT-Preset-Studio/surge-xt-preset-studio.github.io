#!/usr/bin/env bash
set -euo pipefail

EMSDK_VERSION="${EMSDK_VERSION:-3.1.64}"
EMSDK_HOME="${EMSDK_HOME:?Set EMSDK_HOME to an absolute Emscripten SDK path}"
SURGE_SOURCE="${SURGE_SOURCE:?Set SURGE_SOURCE to an absolute Surge source path}"

for tool in git cmake ninja; do
  if ! command -v "${tool}" >/dev/null 2>&1; then
    echo "error: required host tool '${tool}' was not found on PATH." >&2
    exit 1
  fi
done
for path in EMSDK_HOME SURGE_SOURCE; do
  if [[ "${!path}" != /* ]]; then
    echo "error: ${path} must be an absolute path (received '${!path}')." >&2
    exit 1
  fi
done
mkdir -p -- "$(dirname -- "${EMSDK_HOME}")" "$(dirname -- "${SURGE_SOURCE}")"

if [[ ! -d "${EMSDK_HOME}/.git" ]]; then
  if [[ -e "${EMSDK_HOME}" ]]; then
    echo "error: ${EMSDK_HOME} exists but is not an emsdk Git checkout." >&2
    exit 1
  fi
  git clone --depth 1 https://github.com/emscripten-core/emsdk.git "${EMSDK_HOME}"
fi
"${EMSDK_HOME}/emsdk" install "${EMSDK_VERSION}"
"${EMSDK_HOME}/emsdk" activate "${EMSDK_VERSION}"
# shellcheck disable=SC1091
source "${EMSDK_HOME}/emsdk_env.sh" >/dev/null

if [[ ! -d "${SURGE_SOURCE}/.git" ]]; then
  if [[ -e "${SURGE_SOURCE}" ]]; then
    echo "error: ${SURGE_SOURCE} exists but is not a Surge Git checkout." >&2
    exit 1
  fi
  git clone --depth 1 --branch release_xt_1.3.0 \
    --recurse-submodules --shallow-submodules \
    https://github.com/surge-synthesizer/surge.git "${SURGE_SOURCE}"
else
  git -C "${SURGE_SOURCE}" submodule update --init --recursive
fi

if ! grep -q 'project(Surge VERSION 1.3.0' "${SURGE_SOURCE}/CMakeLists.txt"; then
  echo "error: Surge XT 1.3.0 is required, found a different source at ${SURGE_SOURCE}." >&2
  exit 1
fi

printf 'Emscripten: %s\n' "$(em++ --version | head -1)"
printf 'Surge commit: %s\n' "$(git -C "${SURGE_SOURCE}" rev-parse HEAD)"

# Headless Surge XT AudioWorklet bridge, included only for Emscripten builds.
cmake_minimum_required(VERSION 3.15)

set(SURGE_WASM_OUTPUT_DIR "${CMAKE_BINARY_DIR}/wasm" CACHE PATH "Preview artifact output directory")
file(MAKE_DIRECTORY "${SURGE_WASM_OUTPUT_DIR}")

add_executable(surge-wasm-preview surge_wasm.cpp)
target_compile_features(surge-wasm-preview PRIVATE cxx_std_17)
target_include_directories(surge-wasm-preview PRIVATE
  "${SURGE_SOURCE_DIR}/src/common"
  "${SURGE_SOURCE_DIR}/src/common/dsp"
  "${SURGE_SOURCE_DIR}/src/surge-testrunner"
  "${CMAKE_BINARY_DIR}/geninclude"
)
target_compile_options(surge-wasm-preview PRIVATE -O3 -msimd128 -msse2 -fexceptions)
target_link_libraries(surge-wasm-preview PRIVATE surge-common)
target_link_options(surge-wasm-preview PRIVATE
  -O3
  -msimd128
  -msse2
  -fexceptions
  -sMODULARIZE=1
  -sEXPORT_NAME=createSurgeModule
  -sENVIRONMENT=shell
  -sINVOKE_RUN=0
  -sALLOW_MEMORY_GROWTH=1
  -sINITIAL_MEMORY=268435456
  -sSTACK_SIZE=8388608
  -sFORCE_FILESYSTEM=1
  -sERROR_ON_UNDEFINED_SYMBOLS=1
  "-sEXPORTED_FUNCTIONS=[\"_init_synth\",\"_destroy_synth\",\"_load_fxp\",\"_send_midi\",\"_all_notes_off\",\"_process_block\",\"_malloc\",\"_free\"]"
  "--preload-file=${SURGE_SOURCE_DIR}/resources/surge-shared@/usr/share/surge-xt"
  "--preload-file=${SURGE_SOURCE_DIR}/resources/data/wavetables@/usr/share/surge-xt/wavetables"
  "--preload-file=${SURGE_SOURCE_DIR}/resources/data/tuning_library@/usr/share/surge-xt/tuning_library"
  "--preload-file=${SURGE_SOURCE_DIR}/resources/data/fx_presets@/usr/share/surge-xt/fx_presets"
  "--preload-file=${SURGE_SOURCE_DIR}/resources/data/modulator_presets@/usr/share/surge-xt/modulator_presets"
)
set_target_properties(surge-wasm-preview PROPERTIES
  OUTPUT_NAME surge
  SUFFIX .js
  RUNTIME_OUTPUT_DIRECTORY "${SURGE_WASM_OUTPUT_DIR}"
)

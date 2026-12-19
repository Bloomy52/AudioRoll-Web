cmake_minimum_required(VERSION 3.20)
project(audioroll_web_analysis CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# Only the Detailed analysis: two core files plus stubs. Nothing is copied out of the submodule.
set(CORE ${CMAKE_CURRENT_SOURCE_DIR}/../vendor/AudioRoll/src)
if(NOT EXISTS ${CORE}/spectrogram.cpp)
  message(FATAL_ERROR "vendor/AudioRoll is empty: run `git submodule update --init --depth 1`")
endif()
set(SOURCES ${CORE}/spectrogram.cpp ${CORE}/rollhints.cpp stubs.cpp api.cpp)

option(AR_SIMD "Build with -msimd128 (WASM only)" OFF)

if(EMSCRIPTEN)
  add_executable(analysis ${SOURCES})
  target_include_directories(analysis PRIVATE ${CORE})
  set(FLAGS -O3 -flto -fwasm-exceptions)
  if(AR_SIMD)
    list(APPEND FLAGS -msimd128)
  endif()
  target_compile_options(analysis PRIVATE ${FLAGS})
  target_link_options(analysis PRIVATE ${FLAGS}
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker,node
    -sEXPORT_NAME=createAnalysis
    -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB
    -sEXPORTED_RUNTIME_METHODS=HEAP8,HEAPU8,HEAP16,HEAPU32,HEAPF64
    -sEXPORTED_FUNCTIONS=_malloc,_free
    -sFILESYSTEM=0 -sASSERTIONS=0)
else()
  # Native twin for golden grids.
  add_executable(native_cli ${SOURCES} native_cli.cpp)
  target_include_directories(native_cli PRIVATE ${CORE})
  target_compile_options(native_cli PRIVATE -O2)
  find_package(Threads REQUIRED)
  target_link_libraries(native_cli PRIVATE Threads::Threads)
endif()

#!/usr/bin/env bash
# Builds web/wasm/analysis.{js,wasm}. Uses $EMSDK if set, else ./.emsdk (cloned by this script if missing).
# Env: AR_SIMD=1 to add -msimd128.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if ! command -v emcc >/dev/null; then
  sdk="${EMSDK:-$root/.emsdk}"
  if [ ! -d "$sdk" ]; then
    git clone --depth 1 https://github.com/emscripten-core/emsdk.git "$sdk"
    "$sdk/emsdk" install latest
    "$sdk/emsdk" activate latest
  fi
  # shellcheck disable=SC1091
  source "$sdk/emsdk_env.sh" >/dev/null
fi
emcc --version | head -1

git submodule update --init --depth 1 vendor/AudioRoll
emcmake cmake -S wasm -B build/wasm -DCMAKE_BUILD_TYPE=Release -DAR_SIMD="${AR_SIMD:+ON}"
cmake --build build/wasm -j

mkdir -p web/wasm
cp build/wasm/analysis.js build/wasm/analysis.wasm web/wasm/
ls -l web/wasm

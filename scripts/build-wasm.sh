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
# Only src/ is ever read; keep the rest of the AudioRoll repo (gui, tests, models) off disk.
git -C vendor/AudioRoll sparse-checkout set --no-cone /src/ /LICENSE
[ -f build/ffmpeg-install/lib/libavformat.a ] || ./scripts/build-ffmpeg.sh
emcmake cmake -S wasm -B build/wasm -DCMAKE_BUILD_TYPE=Release -DAR_SIMD="${AR_SIMD:+ON}"
cmake --build build/wasm -j

mkdir -p web/wasm
cp build/wasm/analysis.js build/wasm/analysis.wasm build/wasm/decoder.js build/wasm/decoder.wasm web/wasm/
# Content-hash the .wasm names so a new build is never served from a stale cache.
for m in analysis decoder; do
  rm -f web/wasm/"$m".*.wasm
  h=$(shasum -a 256 web/wasm/$m.wasm | cut -c1-10)
  mv web/wasm/$m.wasm web/wasm/$m.$h.wasm
  sed -i.bak "s/$m\.wasm/$m.$h.wasm/g" web/wasm/$m.js && rm web/wasm/$m.js.bak
done
ls -l web/wasm

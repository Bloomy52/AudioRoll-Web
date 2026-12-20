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
# Record which AudioRoll core went in, for the demo to show: the app's project(VERSION) and the exact commit. Read from
# git, since the sparse checkout leaves CMakeLists.txt off disk and the CI clone is too shallow to have tags.
core_version=$(git -C vendor/AudioRoll show HEAD:CMakeLists.txt | sed -nE 's/^project\(AudioRoll VERSION ([0-9][0-9.]*).*/\1/p' | head -1)
core_commit=$(git -C vendor/AudioRoll rev-parse HEAD)
if [ -z "$core_version" ]; then echo "could not read the AudioRoll version from vendor/AudioRoll/CMakeLists.txt" >&2; exit 1; fi
cat > web/wasm/build.js <<EOF
// Written by scripts/build-wasm.sh from vendor/AudioRoll; do not edit.
export const CORE_VERSION = '$core_version';
export const CORE_COMMIT = '$core_commit';
EOF
echo "AudioRoll core $core_version at ${core_commit:0:7}"
ls -l web/wasm

#!/usr/bin/env bash
# Builds the decode-only FFmpeg static libraries for WASM into build/ffmpeg-install.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
# shellcheck disable=SC1091
source scripts/ffmpeg-flags.sh
if ! command -v emcc >/dev/null; then source "${EMSDK:-$root/.emsdk}/emsdk_env.sh" >/dev/null; fi
emcc --version | head -1
src=build/ffmpeg-src
[ -d "$src" ] || git clone --depth 1 --branch "$FFMPEG_TAG" https://github.com/FFmpeg/FFmpeg.git "$src"
mkdir -p build/ffmpeg-build && cd build/ffmpeg-build
emconfigure "../../$src/configure" --prefix="$root/build/ffmpeg-install" \
  --target-os=none --arch=x86_32 --enable-cross-compile --disable-asm --disable-x86asm --disable-inline-asm --disable-stripping \
  --cc=emcc --cxx=em++ --objcc=emcc --dep-cc=emcc --nm=emnm --ar=emar --ranlib=emranlib \
  --extra-cflags="-O3 -fwasm-exceptions" "${FLAGS[@]}"
emmake make -j"$(sysctl -n hw.ncpu 2>/dev/null || nproc)"
emmake make install
./ffbuild/config.sh 2>/dev/null || true
grep -m1 '^#define FFMPEG_LICENSE' config.h

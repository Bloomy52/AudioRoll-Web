# Puts emcc on PATH: as it is if already there, else from $EMSDK or ./.emsdk (cloned and installed if missing).
# Sourced by build-wasm.sh and build-ffmpeg.sh, with $root set.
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

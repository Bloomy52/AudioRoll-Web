# AudioRoll Web Demo
Try [AudioRoll](https://github.com/Bloomy52/AudioRoll) without installing anything.

**[Open the demo](https://bloomy52.github.io/AudioRoll-Web/)**

## What it is

This is a small taste of AudioRoll that runs right in your browser. Drop in a song or a video, and it guesses the notes being played and shows them as a falling piano roll, the same way the desktop app does. It runs the app's own note-detection code, so what you see here is what the app would show you in Detailed mode.

Your file never leaves your device. Nothing is uploaded, and there are no cookies or analytics.

## What you can do

- Open an audio or video file, drag and drop one, or open a whole folder as a library.
- Watch the notes fall in Detailed mode, with playback, scrubbing, zoom, and repeat.
- Pick which audio track and channels to listen to, for files that have more than one.

## What's only in the app

The demo is a preview, so some things are left for the real thing:

- The demo listens to the first 30 seconds of a file (up to a minute on faster devices). The app takes the whole thing.
- Fast Analysis and Acoustic Event Reconstruction (AER) analysis modes.
- MIDI playback, MIDI sidecars, and `.roll` hint files.
- Video and WAV export.
- Spatial audio.
- A few audio formats the browser version can't decode.

Most of these still show up in the demo, locked, so you know where to find them. If you like what you see, [get AudioRoll](https://github.com/Bloomy52/AudioRoll/releases/latest).

## Running it yourself

You'll need Git, CMake, a C++ compiler, Node, and Python. The build script downloads everything else it needs the first time, so the first build takes a while.

```bash
git clone https://github.com/Bloomy52/AudioRoll-Web.git
cd AudioRoll-Web
./scripts/build-wasm.sh
python3 -m http.server -d web
```

Then open <http://localhost:8000>.

To run the tests:

```bash
node tests/make-golden.mjs && node tests/wasm.test.mjs
```

Every change merged into `main` is built, tested, and published to the demo site automatically.

## License

The web demo is licensed under the GNU General Public License v3.0 only. See [LICENSE](LICENSE) for details. AudioRoll, FFmpeg and other libraries used in this project are licensed under their own licenses. See [THIRD-PARTY-LICENSES](THIRD-PARTY-LICENSES) for details.

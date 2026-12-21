// The page's choices in one place: the analysis modes it offers, the files it opens, the analysis module it loads, the
// roll that draws a result, and how much of a file it plays. main.js reads them once, when it is first imported, so an
// entry module may call configure() before it imports main.js.
import { MIN_SECONDS, MAX_SECONDS } from './config.js';
import { Roll } from './roll.js';

export const setup = {
  appName: 'AudioRoll web demo',

  // The analysis picker, in order. `entry` names the analysis module's export that runs the mode (without the leading
  // underscore); a `locked` mode is listed with its tag and tip but cannot be picked. A mode may also have:
  //   available(entry)  whether an audio entry offers it (default: every entry does)
  //   preferred(entry)  whether an entry opens in it rather than in setup.mode, unless that entry was given another
  //   draw(entry, { pcm, rate, loop })  in place of `entry`: draws without an analysis (`loop` is the sound's loop,
  //                     { start, end } in seconds, or null). Resolves to { createRoll(canvas) },
  //                     a roll that may leave out setColorMode and setPercussion; may reject with an Error to show.
  // Picking a mode with an `entry` makes it setup.mode; picking any mode is remembered for the open entry.
  modes: [
    { id: 'fast', label: 'Fast analysis', locked: true, tag: 'App', title: 'Fast analysis shows spectrum energy. It is in the desktop app.' },
    { id: 'detailed', label: 'Detailed notes', entry: 'ar_analyze' },
    { id: 'events', label: 'Acoustic events', locked: true, tag: 'App', title: 'Acoustic events rebuilds each note and drum hit over time. It is in the desktop app.' },
  ],
  mode: 'detailed',
  modeTitle: 'Detailed notes reduces overtones and noise. Fast analysis and Acoustic events are in the desktop app, with Basic Pitch on macOS.',

  // The file picker's accepted types.
  accept: 'audio/*,video/*,.flac,.opus,.ogg,.m4a,.aac,.mp3,.wav,.aiff,.aif,.wma,.wv,.mka,.caf,.ac3,.dts,.mp4,.m4v,.mov,.mkv,.avi,.ts,.mts,.m2ts,.mpg,.mpeg,.wmv,.flv,.ogv,.3gp,.3g2,.mid,.midi',

  // The analysis module, loaded by the analysis worker: an Emscripten ES module whose default export creates it.
  analysisModule: new URL('../wasm/analysis.js', import.meta.url).href,

  // Extra input for a mode's analysis, or null. Called with (entry, mode) before each analysis; resolves to a
  // Uint8Array, which the export is given after its own arguments as (pointer, length), or to null for none.
  analysisInput: null,

  // The facts line's notes about an audio entry's MIDI sidecar and .roll hints (see library.js), a phrase each.
  entryNotes: entry => [
    ...(entry.sidecar ? [`MIDI sidecar ${entry.sidecar} plays in the app`] : []),
    ...(entry.hints ? ['.roll hints apply in the app'] : []),
  ],

  // Told which entry is open, or null. Called as each entry starts to open, and with null when none is.
  onEntry: null,

  // Makes the roll for an analysed grid; `mode` is the mode's id. A roll has the methods of FallingView (falling.js)
  // and Roll (roll.js): setFall, resize, render(view), hitY, pps and fall, setColorMode and setPercussion, and may have
  // destroy(), called when it is replaced, and setLoop(loop) and setRepeat(span) (FallingView's), told the sound's loop
  // and what Repeat plays again, { start, end } in seconds or null.
  createRoll: (canvas, grid, mode) => new Roll(canvas, grid),

  // Opens a MIDI file, or null to show that MIDI plays in the desktop app. Called with the File; resolves to
  // { pcm: Int16Array of interleaved stereo, rate, createRoll(canvas) } and may reject with an Error to show.
  openMidi: null,

  // How much of a file is played and analysed. Infinity for either means the whole file.
  minSeconds: MIN_SECONDS,
  maxSeconds: MAX_SECONDS,
  // Whether reaching the end of a clip shows the end card.
  endCard: true,

  // Told how each analysis goes, or null. Called with one object:
  //   { phase: 'start', name, mode, seconds (of audio), cancel() }  cancel stops it and goes back to choosing a file
  //   { phase: 'estimate', seconds (projected on this device), clipSeconds }
  //   { phase: 'done', seconds (taken), clipSeconds } | { phase: 'failed', message } | { phase: 'stopped' }
  // Every start ends in exactly one of done, failed or stopped (another file or mode, or cancel()).
  onAnalysis: null,

  // The status line's notices, a line each.
  notices: [
    `Web demo: the first ${MIN_SECONDS} seconds of a file (up to ${MAX_SECONDS} on a fast device), in Detailed notes.`,
    'Fast analysis, Acoustic events, MIDI playback, and video and WAV export are in the desktop app.',
    'Everything runs on this device; nothing is uploaded.',
  ],
};

export function configure(changes) {
  Object.assign(setup, changes);
}

export const modeById = id => setup.modes.find(m => m.id === id);

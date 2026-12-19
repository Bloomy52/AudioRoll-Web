// Ported from the app: peaksOf (gui/jobs.cpp), measurePlaybackGain (src/loudness.cpp) and antiClipGain (src/level.hpp).
// All take interleaved stereo s16.
export const PEAK_BINS = 1200;

// Normalised 0..1 envelope for the waveform strip.
export function peaksOf(stereo) {
  const peaks = new Float32Array(PEAK_BINS), frames = stereo.length / 2;
  if (!frames) return peaks;
  for (let bin = 0; bin < PEAK_BINS; bin++) {
    const from = Math.floor((bin * frames) / PEAK_BINS);
    const end = Math.min(frames, Math.max(from + 1, Math.floor(((bin + 1) * frames) / PEAK_BINS)));
    let top = 0, energy = 0;
    for (let f = from; f < end; f++) {
      const level = Math.max(Math.abs(stereo[2 * f]), Math.abs(stereo[2 * f + 1]));
      if (level > top) top = level;
      energy += level * level;
    }
    const rms = end > from ? Math.sqrt(energy / (end - from)) : 0;
    peaks[bin] = Math.min(1, (0.4 * top + 0.9 * rms) / 32768);
  }
  return peaks;
}

const FULL = 32768, SILENCE_DB = -60, RELATIVE_GATE_DB = -10, WINDOW_SECONDS = 0.4;
const TARGET_RMS_DB = -20, MAX_BOOST_DB = 18, PEAK_CEILING_DB = -1;

// How far auto volume raises or lowers playback, in dB.
export function playbackGainDb(stereo, rate) {
  const frames = stereo.length / 2;
  if (!frames || !rate) return 0;
  let peak = 0;
  for (let i = 0; i < stereo.length; i++) { const a = Math.abs(stereo[i]); if (a > peak) peak = a; }
  const peakDb = peak > 0 ? 20 * Math.log10(peak / FULL) : -200;
  const window = Math.max(1, Math.floor(WINDOW_SECONDS * rate)), powers = [];
  for (let from = 0; from < frames; from += window) {
    const to = Math.min(frames, from + window);
    let sum = 0;
    for (let i = 2 * from; i < 2 * to; i++) sum += stereo[i] * stereo[i];
    powers.push(sum / (2 * (to - from) * FULL * FULL));
  }
  const average = floor => { let s = 0, n = 0; for (const p of powers) if (p > floor) { s += p; n++; } return n ? s / n : 0; };
  const silence = 10 ** (SILENCE_DB / 10), audible = average(silence), headroom = PEAK_CEILING_DB - peakDb;
  if (audible <= 0) return Math.min(0, headroom);
  const music = average(Math.max(silence, audible * 10 ** (RELATIVE_GATE_DB / 10)));
  const rmsDb = music > 0 ? 10 * Math.log10(music) : -200;
  return Math.min(TARGET_RMS_DB - rmsDb, headroom, MAX_BOOST_DB);
}

// A sound that touches full scale is turned down to -1 dBFS; anything else keeps its level.
export function antiClipGain(stereo) {
  let peak = 0;
  for (let i = 0; i < stereo.length; i++) { const a = Math.abs(stereo[i]); if (a > peak) peak = a; }
  return peak >= 32767 ? (0.891 * 32767) / peak : 1;
}

// studio.cpp playbackLevel: a cut by auto volume counts towards anti-clipping's.
export const playbackLevel = (autoGain, clipGain) => (autoGain < 1 ? Math.min(autoGain, clipGain) : autoGain * clipGain);

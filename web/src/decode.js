// Decoding with the demo's own audio-only FFmpeg build (n9.1, decode-only, no external libraries; see
// scripts/build-ffmpeg.sh and wasm/decoder.c). Output is interleaved stereo s16 at the file's own sample rate, as in
// the app. The decoder lives in a worker that is terminated as soon as it answers, freeing its memory before analysis.
export class DecodeError extends Error {}

// The app's labels: Studio::audioTracks (buildTrackLabel in src/ffmpeg_audio.cpp) and Studio::channelPairs.
export function trackLabel(index, { channels, codec, language, title }) {
  const parts = [`Track ${index + 1}`];
  // Generic MP4/MOV handler names are not titles.
  const named = /^(SoundHandler|Core Media Audio)$/i.test(title) ? '' : title;
  if (named) parts.push(named);
  else if (language && language.toLowerCase() !== 'und') parts.push(language.toUpperCase());
  if (channels === 1) parts.push('Mono');
  else if (channels === 2) parts.push('Stereo');
  else if (channels > 0) parts.push(`${channels} ch`);
  if (codec) parts.push(codec.toUpperCase());
  return parts.join(' · ');
}
export function channelPairs(channels) {
  const labels = [];
  for (let c = 0; c < channels; c += 2) labels.push(c + 1 < channels ? `${c + 1} & ${c + 2}` : `${c + 1} (mono)`);
  return labels;
}

// `track` is the n-th audio stream, the first by default; `pair` the channel pair within it (see wasm/decoder.c).
export function decode(file, maxSeconds, { track = 0, pair = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./decode-worker.js', import.meta.url), { type: 'module' });
    const done = (fn, v) => { worker.terminate(); fn(v); };
    worker.onmessage = ({ data }) => {
      if (data.error) return done(reject, Object.assign(new DecodeError(data.error), { tracks: data.tracks || [] }));
      if (data.rate < 8000) return done(reject, new DecodeError('That audio has too low a sample rate to analyze.'));
      done(resolve, { pcm: data.pcm, rate: data.rate, channels: data.channels || 2, tracks: data.tracks, loop: data.loop || null });
    };
    worker.onerror = e => done(reject, new DecodeError(e.message || 'The decoder failed to start.'));
    worker.postMessage({ file, maxSeconds, track, pair });
  });
}

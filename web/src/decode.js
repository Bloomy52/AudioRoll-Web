// Decoding with the demo's own audio-only FFmpeg build (n9.1, decode-only, no external libraries; see
// scripts/build-ffmpeg.sh and wasm/decoder.c). Output is interleaved stereo s16 at the file's own sample rate, as in
// the app. The decoder lives in a worker that is terminated as soon as it answers, freeing its memory before analysis.
export class DecodeError extends Error {}

export function decode(file, maxSeconds) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./decode-worker.js', import.meta.url), { type: 'module' });
    const done = (fn, v) => { worker.terminate(); fn(v); };
    worker.onmessage = ({ data }) => {
      if (data.error) return done(reject, new DecodeError(data.error));
      if (data.rate < 8000) return done(reject, new DecodeError('That audio has too low a sample rate to analyze.'));
      done(resolve, { pcm: data.pcm, rate: data.rate, channels: data.channels || 2 });
    };
    worker.onerror = e => done(reject, new DecodeError(e.message || 'The decoder failed to start.'));
    worker.postMessage({ file, maxSeconds });
  });
}

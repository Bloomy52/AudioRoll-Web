// Decode worker. One file, audio track and channel pair in; interleaved stereo s16 and the file's audio tracks out. The WORKERFS mount reads the picked File in place, so a big
// file is never copied into memory. The worker is terminated afterwards, which frees the whole decoder heap.
// Also out: the file's loop, { start, end } in frames of the decoded audio (end exclusive), or null.
import createDecoder from '../wasm/decoder.js';

const ERRORS = {
  1: "That file couldn't be opened. Is it an audio or video file?",
  2: 'No audio found in that file.',
  3: "That audio couldn't be decoded.",
  4: 'That file is too large for the demo. Try a smaller one.',
};

self.onmessage = async ({ data: { file, maxSeconds, track, pair } }) => {
  try {
    const M = await createDecoder();
    M.FS.mkdir('/in');
    M.FS.mount(M.WORKERFS, { blobs: [{ name: 'input', data: file }] }, '/in');
    const len = M.lengthBytesUTF8('/in/input') + 1, path = M._malloc(len);
    M.stringToUTF8('/in/input', path, len);
    const d = M._ard_decode(path, maxSeconds, track, pair);
    M._free(path);
    const text = p => (p ? M.UTF8ToString(p) : '');
    const tracks = Array.from({ length: M._ard_track_count(d) }, (_, i) => ({
      channels: M._ard_track_channels(d, i), codec: text(M._ard_track_codec(d, i)),
      language: text(M._ard_track_language(d, i)), title: text(M._ard_track_title(d, i)),
    }));
    const error = M._ard_error(d), frames = M._ard_frames(d), rate = M._ard_rate(d), channels = M._ard_channels(d);
    // The tracks go back with an error too, so a file whose first track cannot be decoded can still play another.
    if (error || !frames) { M._ard_free(d); self.postMessage({ error: ERRORS[error] || ERRORS[3], tracks }); return; }
    const at = M._ard_pcm(d) >> 1;
    const pcm = M.HEAP16.slice(at, at + frames * 2);
    const loopStart = M._ard_loop_start(d), loopEnd = M._ard_loop_end(d);
    const loop = loopEnd > loopStart ? { start: loopStart, end: loopEnd } : null;
    M._ard_free(d);
    self.postMessage({ pcm, rate, channels, tracks, loop }, [pcm.buffer]);
  } catch (e) {
    self.postMessage({ error: `That file couldn't be decoded (${e?.message || e}).` });
  }
};

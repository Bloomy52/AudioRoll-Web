// Decode worker. One file in, interleaved stereo s16 out. The WORKERFS mount reads the picked File in place, so a big
// file is never copied into memory. The worker is terminated afterwards, which frees the whole decoder heap.
import createDecoder from '../wasm/decoder.js';

const ERRORS = {
  1: "That file couldn't be opened. Is it an audio or video file?",
  2: 'No audio found in that file.',
  3: "That audio couldn't be decoded.",
  4: 'That file is too large for the demo. Try a smaller one.',
};

self.onmessage = async ({ data: { file, maxSeconds } }) => {
  try {
    const M = await createDecoder();
    M.FS.mkdir('/in');
    M.FS.mount(M.WORKERFS, { blobs: [{ name: 'input', data: file }] }, '/in');
    const len = M.lengthBytesUTF8('/in/input') + 1, path = M._malloc(len);
    M.stringToUTF8('/in/input', path, len);
    const d = M._ard_decode(path, maxSeconds);
    M._free(path);
    const error = M._ard_error(d), frames = M._ard_frames(d), rate = M._ard_rate(d), channels = M._ard_channels(d);
    if (error || !frames) { M._ard_free(d); self.postMessage({ error: ERRORS[error] || ERRORS[3] }); return; }
    const at = M._ard_pcm(d) >> 1;
    const pcm = M.HEAP16.slice(at, at + frames * 2);
    M._ard_free(d);
    self.postMessage({ pcm, rate, channels }, [pcm.buffer]);
  } catch (e) {
    self.postMessage({ error: `That file couldn't be decoded (${e?.message || e}).` });
  }
};

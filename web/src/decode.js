// Decoding. The real path is Louie's custom audio-only FFmpeg WASM build (web/ffmpeg/, ffmpeg.wasm 0.12 wrapper API).
// Until that folder exists a Web Audio fallback keeps the demo usable in development; it is reported as `via: 'webaudio'`
// and the UI says so in the console only. Output is interleaved stereo s16 at the file's own rate, as the app does.
import { MAX_FILE_BYTES_NO_WORKERFS } from './config.js';

export class DecodeError extends Error {}

const FFMPEG_ENTRY = new URL('../ffmpeg/ffmpeg/index.js', import.meta.url).href; // ffmpeg.wasm wrapper (ESM)
const CORE_URL = new URL('../ffmpeg/ffmpeg-core.js', import.meta.url).href;
const WASM_URL = new URL('../ffmpeg/ffmpeg-core.wasm', import.meta.url).href;

async function ffmpegAvailable() {
  try {
    const r = await fetch(WASM_URL, { method: 'HEAD' });
    return r.ok && !/text\/html/.test(r.headers.get('content-type') || '');
  } catch { return false; }
}

// Reads rate and PCM out of the WAV FFmpeg wrote (16-bit stereo; the data size may be unset, so trust the file length).
function parseWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 44 || v.getUint32(0, false) !== 0x52494646) throw new DecodeError('Unexpected decoder output.');
  let at = 12, rate = 0, channels = 0;
  while (at + 8 <= bytes.length) {
    const id = v.getUint32(at, false), size = v.getUint32(at + 4, true);
    if (id === 0x666d7420) { channels = v.getUint16(at + 10, true); rate = v.getUint32(at + 12, true); }
    if (id === 0x64617461) {
      const end = size === 0xffffffff || at + 8 + size > bytes.length ? bytes.length : at + 8 + size;
      const frames = Math.floor((end - at - 8) / (2 * channels));
      const pcm = new Int16Array(frames * channels);
      new Uint8Array(pcm.buffer).set(bytes.subarray(at + 8, at + 8 + frames * channels * 2));
      return { pcm, rate, channels };
    }
    at += 8 + size + (size & 1);
  }
  throw new DecodeError('Unexpected decoder output.');
}

async function decodeWithFfmpeg(file, maxSeconds) {
  const { FFmpeg } = await import(/* @vite-ignore */ FFMPEG_ENTRY);
  const ff = new FFmpeg();
  try {
    await ff.load({ coreURL: CORE_URL, wasmURL: WASM_URL });
    let input = 'input';
    try {
      await ff.createDir('/in');
      await ff.mount('WORKERFS', { blobs: [{ name: 'input', data: file }] }, '/in'); // No copy of the file into memory.
      input = '/in/input';
    } catch {
      if (file.size > MAX_FILE_BYTES_NO_WORKERFS) throw new DecodeError('That file is too large for the demo. Try a smaller one.');
      await ff.writeFile('input', new Uint8Array(await file.arrayBuffer()));
    }
    const code = await ff.exec(['-hide_banner', '-loglevel', 'error', '-i', input, '-t', String(maxSeconds),
      '-vn', '-sn', '-dn', '-ac', '2', '-c:a', 'pcm_s16le', '-f', 'wav', 'out.wav']);
    if (code !== 0) throw new DecodeError("That file couldn't be decoded. Is it an audio file?");
    const out = await ff.readFile('out.wav');
    const wav = parseWav(out instanceof Uint8Array ? out : new TextEncoder().encode(out));
    if (!wav.pcm.length) throw new DecodeError('No audio found in that file.');
    return { pcm: wav.pcm, rate: wav.rate, via: 'ffmpeg' };
  } finally {
    ff.terminate(); // Free the decoder before the analysis starts.
  }
}

async function decodeWithWebAudio(file, maxSeconds) {
  if (file.size > MAX_FILE_BYTES_NO_WORKERFS) throw new DecodeError('That file is too large for the demo. Try a smaller one.');
  let audio;
  try {
    audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await file.arrayBuffer());
  } catch { throw new DecodeError("That file couldn't be decoded. Is it an audio file?"); }
  const rate = audio.sampleRate, frames = Math.min(audio.length, Math.floor(maxSeconds * rate));
  const l = audio.getChannelData(0), r = audio.numberOfChannels > 1 ? audio.getChannelData(1) : l;
  const pcm = new Int16Array(frames * 2);
  const q = x => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < frames; i++) { pcm[i * 2] = q(l[i]); pcm[i * 2 + 1] = q(r[i]); }
  return { pcm, rate, via: 'webaudio' };
}

export async function decode(file, maxSeconds) {
  const result = (await ffmpegAvailable()) ? await decodeWithFfmpeg(file, maxSeconds) : await decodeWithWebAudio(file, maxSeconds);
  if (result.rate < 8000) throw new DecodeError('That audio has too low a sample rate to analyze.');
  return result;
}

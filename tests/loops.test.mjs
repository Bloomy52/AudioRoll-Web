// Checks the decoder's loop, as the app finds it (src/wav.cpp, src/ffmpeg_audio.cpp): WAV smpl and AIFF INST loops,
// LOOPSTART tags with LOOPEND, LOOPLENGTH or neither, an end past the audio clamped to it, a loop moved to the
// decoded rate, and a part of a file that a loop runs past.
// Run after scripts/build-wasm.sh: node tests/loops.test.mjs   (the tag cases need ffmpeg on PATH to make FLAC files)
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import createDecoder from '../web/wasm/decoder.js';
import createAnalysis from '../web/wasm/analysis.js';

const M = await createDecoder();
let failed = false;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed = true; };

// Seconds of a quiet stereo tone at `rate`, as 16-bit samples.
function tone(seconds, rate) {
  const n = Math.round(seconds * rate), out = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) out[2 * i] = out[2 * i + 1] = Math.round(4000 * Math.sin(2 * Math.PI * 440 * i / rate));
  return out;
}
const le32 = n => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const be32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = n => [(n >>> 8) & 255, n & 255];
const text = s => [...s].map(c => c.charCodeAt(0));
const chunk = (id, body, size32) => [...text(id), ...size32(body.length), ...body, ...(body.length & 1 ? [0] : [])];

// A WAV, with a smpl chunk looping `start` to `endInclusive` when given.
function wav(samples, rate, loop) {
  const data = [...new Uint8Array(samples.buffer)];
  const fmt = [...le32(1).slice(0, 2), 2, 0, ...le32(rate), ...le32(rate * 4), 4, 0, 16, 0];
  const smpl = loop ? [...new Array(28).fill(0), ...le32(1), ...le32(0), ...le32(0), ...le32(0), ...le32(loop[0]), ...le32(loop[1]), ...le32(0), ...le32(0)] : null;
  const body = [...text('WAVE'), ...chunk('fmt ', fmt, le32), ...(smpl ? chunk('smpl', smpl, le32) : []), ...chunk('data', data, le32)];
  return new Uint8Array([...text('RIFF'), ...le32(body.length), ...body]);
}

// An AIFF with MARK positions and an INST sustain loop between markers `ids`.
function aiff(samples, rate, marks, ids) {
  const frames = samples.length / 2, be = new Uint8Array(samples.length * 2);
  for (let i = 0; i < samples.length; i++) { be[2 * i] = (samples[i] >> 8) & 255; be[2 * i + 1] = samples[i] & 255; }
  // 80-bit extended rate, for rates under 2^16.
  const exp = 16383 + Math.floor(Math.log2(rate)), mant = rate * 2 ** (63 - Math.floor(Math.log2(rate)));
  const hi = Math.floor(mant / 2 ** 32), ext = [...be16(exp), ...be32(hi), ...be32(0)];
  const comm = [...be16(2), ...be32(frames), ...be16(16), ...ext];
  const mark = [...be16(marks.length), ...marks.flatMap(([id, pos]) => [...be16(id), ...be32(pos), 0, 0])]; // Empty names, padded.
  const inst = [60, 0, 0, 127, 0, 127, 0, 0, ...be16(1), ...be16(ids[0]), ...be16(ids[1]), ...be16(0), ...be16(0), ...be16(0)];
  const ssnd = [...be32(0), ...be32(0), ...be];
  const body = [...text('AIFF'), ...chunk('COMM', comm, be32), ...chunk('MARK', mark, be32), ...chunk('INST', inst, be32), ...chunk('SSND', ssnd, be32)];
  return new Uint8Array([...text('FORM'), ...be32(body.length), ...body]);
}

function decode(bytes, maxSeconds = Infinity) {
  M.FS.writeFile('/in', bytes);
  const len = M.lengthBytesUTF8('/in') + 1, path = M._malloc(len);
  M.stringToUTF8('/in', path, len);
  const d = M._ard_decode(path, maxSeconds, 0, 0);
  M._free(path);
  const out = { error: M._ard_error(d), frames: M._ard_frames(d), rate: M._ard_rate(d), start: M._ard_loop_start(d), end: M._ard_loop_end(d) };
  M._ard_free(d);
  M.FS.unlink('/in');
  out.loop = out.end > out.start ? [out.start, out.end] : null;
  return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const rate = 44100, three = tone(3, rate), frames = 3 * rate;
let r = decode(wav(three, rate, [22050, 66149]));
check(!r.error && r.frames === frames && same(r.loop, [22050, 66150]), `WAV smpl: frames 22050 to 66149 inclusive loop 22050 to 66150 (${JSON.stringify(r.loop)})`);
r = decode(wav(three, rate, [44100, frames]));
check(same(r.loop, [44100, frames]), `WAV smpl ending one frame past the audio is clamped to its end (${JSON.stringify(r.loop)})`);
r = decode(wav(three, rate, [44100, frames + 5000]));
check(same(r.loop, [44100, frames]), `WAV smpl ending well past the audio is clamped to its end, as the app (${JSON.stringify(r.loop)})`);
r = decode(wav(three, rate, null));
check(!r.error && r.loop === null, 'WAV without smpl: no loop');
r = decode(wav(tone(3, 96000), 96000, [96000, 192000 - 1]));
check(r.rate === 48000 && same(r.loop, [48000, 96000]), `96 kHz WAV decoded at 48 kHz: its loop moves with it (${JSON.stringify(r.loop)})`);
r = decode(wav(three, rate, [11025, 33074]), 1);
check(r.frames === rate && same(r.loop, [11025, 33075]), `first second of a file: a loop inside it is kept (${JSON.stringify(r.loop)})`);
r = decode(wav(three, rate, [22050, 66149]), 1);
check(r.frames === rate && r.loop === null, 'first second of a file: a loop that runs past it is left out');

r = decode(aiff(three, rate, [[1, 30000], [2, 90000]], [1, 2]));
check(!r.error && same(r.loop, [30000, 90000]), `AIFF INST sustain loop between MARK positions (${JSON.stringify(r.loop)})`);
r = decode(aiff(three, rate, [[1, 30000], [2, frames + 10]], [1, 2]));
check(same(r.loop, [30000, frames]), `AIFF loop end past the audio is clamped (${JSON.stringify(r.loop)})`);

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
if (!ffmpeg) console.log('skipped: tag cases (no ffmpeg on PATH)');
else {
  const dir = mkdtempSync(join(tmpdir(), 'loops-'));
  const flac = (name, tags) => {
    const out = join(dir, name);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${rate}:duration=3`, '-ac', '2',
      ...Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]), out]);
    return new Uint8Array(readFileSync(out));
  };
  r = decode(flac('a.flac', { LOOPSTART: 10000, LOOPLENGTH: 50000 }));
  check(same(r.loop, [10000, 60000]), `LOOPSTART and LOOPLENGTH tags (${JSON.stringify(r.loop)})`);
  r = decode(flac('b.flac', { loopstart: 10000, loopend: 70000 }));
  check(same(r.loop, [10000, 70000]), `loopstart and loopend tags in lower case (${JSON.stringify(r.loop)})`);
  r = decode(flac('c.flac', { LOOPSTART: 20000 }));
  check(same(r.loop, [20000, frames]), `LOOPSTART alone loops to the end, as RPG Maker reads it (${JSON.stringify(r.loop)})`);
  r = decode(flac('d.flac', { LOOPSTART: 20000 }), 1);
  check(r.loop === null, 'LOOPSTART alone, first second only: left out, as the end was not decoded');
  r = decode(flac('e.flac', { LOOPSTART: 'soon', LOOPEND: 70000 }));
  check(r.loop === null, 'a LOOPSTART that is not a number: no loop');
  r = decode(flac('f.flac', { LOOPSTART: 50000, LOOPEND: 50000 }));
  check(r.loop === null, 'an empty loop: no loop');
  rmSync(dir, { recursive: true });
}
// The analysis with a loop (ar_set_loop): one that runs to the end of the audio changes the rows near the end, which
// hear the loop start after it; one that ends earlier, or none, leaves the grid as it was.
{
  const A = await createAnalysis();
  // A tone that runs to the end, as a seamless loop does: without the loop the last rows hear it stop; with one,
  // they hear it carry on from the loop start (a whole number of cycles in, so the wrap is seamless).
  const n = 3 * rate, pcm = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) pcm[2 * i] = pcm[2 * i + 1] = Math.round(8000 * Math.sin(2 * Math.PI * 220.5 * i / rate));
  const grid = () => {
    const ptr = A._malloc(pcm.byteLength);
    A.HEAP16.set(pcm, ptr >> 1);
    const h = A._ar_analyze(ptr, n, rate);
    A._free(ptr);
    const cells = A._ar_rows(h) * A._ar_keys(), level = A.HEAPU8.slice(A._ar_level(h), A._ar_level(h) + cells);
    A._ar_free(h);
    return level;
  };
  const differ = (a, b) => a.reduce((c, v, i) => c + (v !== b[i]), 0);
  const plain = grid();
  A._ar_set_loop(0, n);
  const looped = grid();
  check(A._ar_loop_start() === 0 && A._ar_loop_end() === n, 'ar_set_loop: the loop is kept for the analyses that follow');
  A._ar_set_loop(0, n - rate);
  const early = grid();
  A._ar_set_loop(0, 0);
  const cleared = grid();
  check(differ(plain, looped) > 0, `a loop to the end of the audio changes the grid (${differ(plain, looped)} cells)`);
  check(differ(plain, early) === 0 && differ(plain, cleared) === 0, 'a loop that ends earlier, or none, leaves it as it was');
}
process.exit(failed ? 1 : 0);

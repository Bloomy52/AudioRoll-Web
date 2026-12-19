// Times a dense 30 s stereo clip (many overlapping notes + noise) through the WASM module in Node.
import createAnalysis from '../web/wasm/analysis.js';
const rate = Number(process.argv[2] || 44100), secs = Number(process.argv[3] || 30);
const n = rate * secs, pcm = new Int16Array(n * 2);
let seed = 1; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
for (let k = 0; k < 120; k++) {
  const f = 55 * 2 ** (Math.floor(rnd() * 48) / 12), a = Math.floor(rnd() * (n - rate)), d = Math.floor(rate * (0.2 + rnd()));
  for (let i = 0; i < d && a + i < n; i++) {
    let s = 0; for (let h = 1; h <= 5; h++) s += Math.sin(2 * Math.PI * f * h * i / rate) / h;
    s *= 2500 * Math.exp(-i / rate * 2); pcm[(a + i) * 2] += s; pcm[(a + i) * 2 + 1] += s;
  }
}
for (let i = 0; i < pcm.length; i++) pcm[i] += (rnd() - 0.5) * 400;
const M = await createAnalysis(); const p = M._malloc(pcm.byteLength); M.HEAP16.set(pcm, p >> 1);
const t = performance.now(); const h = M._ar_analyze(p, n, rate);
console.log(`${secs}s @${rate} Hz: ${(performance.now() - t).toFixed(0)} ms, rows=${M._ar_rows(h)}, heap=${(M.HEAPU8.length / 1048576).toFixed(0)} MB`);

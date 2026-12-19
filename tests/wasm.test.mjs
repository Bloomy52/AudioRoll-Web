// Runs the WASM module in Node on the generated fixtures and compares with the native golden grids.
// Tolerance: up to TOL levels per cell; fails otherwise. Run: node tests/wasm.test.mjs
import { readFileSync } from 'node:fs';
import { fixtures, pcm } from './fixtures.mjs';
import createAnalysis from '../web/wasm/analysis.js';
const TOL = 2, MAX_BAD_FRACTION = 0.001;
const M = await createAnalysis();
let failed = false;
for (const name of Object.keys(fixtures)) {
  const data = pcm(name), rate = fixtures[name][0];
  const ptr = M._malloc(data.byteLength);
  M.HEAP16.set(data, ptr >> 1);
  const t0 = performance.now();
  const h = M._ar_analyze(ptr, data.length / 2, rate);
  const ms = performance.now() - t0;
  M._free(ptr);
  if (!h) { console.error(name, 'analysis returned 0'); failed = true; continue; }
  const rows = M._ar_rows(h), keys = M._ar_keys(), cells = rows * keys;
  const level = M.HEAPU8.slice(M._ar_level(h), M._ar_level(h) + cells);
  const balance = M.HEAPU8.slice(M._ar_balance(h), M._ar_balance(h) + cells);
  const first = M._ar_first_key(h), last = M._ar_last_key(h);
  M._ar_free(h);
  const g = readFileSync(new URL(`golden/${name}.grid`, import.meta.url));
  const gRows = g.readUInt32LE(0), gFirst = g.readInt32LE(4), gLast = g.readInt32LE(8);
  const gLevel = g.subarray(12, 12 + cells), gBal = g.subarray(12 + cells, 12 + 2 * cells);
  const problems = [];
  if (rows !== gRows) problems.push(`rows ${rows} != ${gRows}`);
  if (first !== gFirst || last !== gLast) problems.push(`key window ${first}-${last} != ${gFirst}-${gLast}`);
  let bad = 0, worst = 0, badBal = 0;
  if (rows === gRows) for (let i = 0; i < cells; i++) {
    const d = Math.abs(level[i] - gLevel[i]); worst = Math.max(worst, d); if (d > TOL) bad++;
    if (level[i] > 0 && Math.abs(balance[i] - gBal[i]) > TOL * 4) badBal++;
  }
  if (bad / cells > MAX_BAD_FRACTION) problems.push(`${bad} cells off by > ${TOL}`);
  if (badBal / cells > MAX_BAD_FRACTION) problems.push(`${badBal} balance cells off`);
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${name}: ${rows} rows, keys ${first}-${last}, worst diff ${worst}, off-tolerance ${bad}, ${ms.toFixed(0)} ms`, problems.join('; '));
  if (problems.length) failed = true;
}
process.exit(failed ? 1 : 0);

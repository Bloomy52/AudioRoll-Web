// Analysis worker. Owns the WASM module; nothing else touches it.
// In:  {type:'analyze', pcm:Int16Array (interleaved stereo), rate, module:URL, entry:export name, input:Uint8Array|null, loop:{start,end}|null (frames), opts:{minSeconds,maxSeconds,targetSeconds,probeSeconds,safety}}
// Out: {type:'estimate', seconds, clipSeconds} then {type:'done', grid, clipSeconds, measured} | {type:'error', message}
// The module comes from the page (an Emscripten ES module), loaded once per worker.
let modulePromise;
const load = url => (modulePromise ??= import(url).then(m => m.default()));

// `input` (bytes or null) follows the export's own arguments as (pointer, length).
function run(M, analyse, pcm, frames, rate, input) {
  const bytes = frames * 4;
  const ptr = M._malloc(bytes);
  if (!ptr) throw new Error('out of memory');
  const extra = input ? M._malloc(Math.max(1, input.length)) : 0;
  try {
    if (input && !extra) throw new Error('out of memory');
    M.HEAP16.set(pcm.subarray(0, frames * 2), ptr >> 1); // HEAP16 is re-read: the heap may have grown.
    if (input) M.HEAPU8.set(input, extra);
    const t0 = performance.now();
    const h = input ? analyse(ptr, frames, rate, extra, input.length) : analyse(ptr, frames, rate);
    return { h, ms: performance.now() - t0 };
  } finally {
    M._free(ptr);
    if (extra) M._free(extra);
  }
}

function takeGrid(M, h) {
  const rows = M._ar_rows(h), keys = M._ar_keys(), bands = M._ar_percussion_bands();
  const copy = (p, n) => M.HEAPU8.slice(p, p + n);
  return {
    rows, keys, keyBase: M._ar_key_base(), hop: M._ar_hop(h),
    firstKey: M._ar_first_key(h), lastKey: M._ar_last_key(h), bands,
    level: copy(M._ar_level(h), rows * keys),
    balance: copy(M._ar_balance(h), rows * keys),
    percussion: copy(M._ar_percussion(h), rows * bands),
    percussionKey: copy(M._ar_percussion_key(h), rows * bands),
  };
}

self.onmessage = async ({ data }) => {
  if (data.type !== 'analyze') return;
  try {
    const M = await load(data.module);
    const analyse = M[`_${data.entry}`];
    if (typeof analyse !== 'function') throw new Error(`The analysis module has no ${data.entry}.`);
    const { pcm, rate, opts, input, loop } = data;
    // The sound's loop, for a module that takes one: kept only for a run whose audio it fits in. The timing run has
    // none, so it is timed as before.
    const setLoop = frames => M._ar_set_loop?.(loop && loop.end <= frames ? loop.start : 0, loop && loop.end <= frames ? loop.end : 0);
    const total = Math.floor(pcm.length / 2);
    const available = total / rate;
    let clipSeconds = Math.min(available, opts.minSeconds);
    let perSecondMs = 0;

    // Time a short stretch to learn this device's speed: it picks the clip length and paces the progress bar.
    const probeFrames = Math.min(total, Math.round(opts.probeSeconds * rate));
    if (available > 6 && probeFrames > rate) {
      setLoop(0);
      const p = run(M, analyse, pcm, probeFrames, rate, input);
      if (p.h) M._ar_free(p.h);
      perSecondMs = (p.ms / (probeFrames / rate)) * opts.safety;
      if (available > opts.minSeconds) {
        const wanted = Math.min(available, opts.maxSeconds);
        if ((perSecondMs * wanted) / 1000 <= opts.targetSeconds) clipSeconds = wanted;
      }
    }
    self.postMessage({ type: 'estimate', seconds: (perSecondMs * clipSeconds) / 1000, clipSeconds });

    const frames = Math.floor(clipSeconds * rate);
    const t0 = performance.now();
    setLoop(frames);
    const { h } = run(M, analyse, pcm, frames, rate, input);
    if (!h) throw new Error('The analysis could not read that audio.');
    const grid = takeGrid(M, h);
    M._ar_free(h);
    const measured = performance.now() - t0;
    const transfer = [grid.level.buffer, grid.balance.buffer, grid.percussion.buffer, grid.percussionKey.buffer];
    self.postMessage({ type: 'done', grid, clipSeconds, measured, heapMB: M.HEAPU8.length / 1048576 }, transfer);
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e?.message || e) });
  }
};

import { TARGET_ANALYSIS_SECONDS, PROBE_SECONDS, PROBE_SAFETY } from './config.js';
import { setup } from './setup.js';

// Runs a mode's analysis in a worker. onEstimate(seconds, clipSeconds) fires once the device has been timed. `input` is
// setup.analysisInput's bytes for it, or null; `loop` the sound's loop in frames ({ start, end }), or null.
export function analyze(pcm, rate, onEstimate, mode, input = null, loop = null) {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const promise = new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.type === 'estimate') onEstimate?.(data.seconds, data.clipSeconds);
      else if (data.type === 'done') { worker.terminate(); resolve(data); }
      else if (data.type === 'error') { worker.terminate(); reject(new Error(data.message)); }
    };
    worker.onerror = e => { worker.terminate(); reject(new Error(e.message || 'The analysis worker failed to start.')); };
    worker.postMessage({
      type: 'analyze', pcm, rate, module: setup.analysisModule, entry: mode.entry, input, loop,
      opts: { minSeconds: setup.minSeconds, maxSeconds: setup.maxSeconds, targetSeconds: TARGET_ANALYSIS_SECONDS, probeSeconds: PROBE_SECONDS, safety: PROBE_SAFETY },
    });
  });
  return { promise, cancel: () => worker.terminate() };
}

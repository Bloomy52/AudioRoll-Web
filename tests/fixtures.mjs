// Generated, royalty-free test signals (no recordings). Returns interleaved stereo Int16Array.
function note(out, rate, midi, start, dur, amp, pan) {
  const f = 440 * 2 ** ((midi - 69) / 12);
  const a = Math.floor(start * rate), n = Math.floor(dur * rate);
  const l = Math.cos(pan * Math.PI / 2), r = Math.sin(pan * Math.PI / 2);
  for (let i = 0; i < n && a + i < out.length / 2; i++) {
    const t = i / rate;
    const env = Math.min(1, t / 0.01) * Math.exp(-t * 1.5) * Math.min(1, (dur - t) / 0.05);
    let s = 0;
    for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * f * h * t) / h;
    s *= amp * env;
    out[(a + i) * 2] += s * l;
    out[(a + i) * 2 + 1] += s * r;
  }
}

function render(rate, secs, notes) {
  const f = new Float32Array(Math.floor(rate * secs) * 2);
  for (const n of notes) note(f, rate, ...n);
  return Int16Array.from(f, v => Math.max(-32768, Math.min(32767, Math.round(v * 6000))));
}

export const fixtures = {
  // name: [rate, seconds, notes as [midi, start, dur, amp, pan]]
  scale44: [44100, 4, [60, 62, 64, 65, 67, 69, 71, 72].map((m, i) => [m, i * 0.5, 0.5, 1, 0.5])],
  chord48: [48000, 4, [[48, 0, 3.5, 1, 0.3], [60, 0, 3.5, 1, 0.5], [64, 0.5, 3, 1, 0.5], [67, 1, 2.5, 1, 0.7], [72, 2, 1.5, 1, 0.5]]],
  bass22: [22050, 3, [[36, 0, 1, 1, 0.5], [43, 1, 1, 1, 0.5], [48, 2, 1, 1, 0.5], [84, 0.5, 0.25, 0.7, 0.2], [88, 1.5, 0.25, 0.7, 0.8]]],
};

export const pcm = name => {
  const [rate, secs, notes] = fixtures[name];
  return render(rate, secs, notes);
};

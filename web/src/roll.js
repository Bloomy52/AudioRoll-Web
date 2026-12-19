// The falling roll, ported from the app's SpectrumRoll (gui/spectrumroll.cpp, gui/shapes.hpp).
// The grid becomes one small texture (a column per key, a row per 10 ms); each frame draws the visible slice of it
// into a lane per key, then the keyboard with its lit keys. shownLevel, the 0.5 floor and 0.04 edge come from
// src/spectrogram.hpp; colours and proportions from shapes.hpp.
const SHOWN_FLOOR = 0.5, SHOWN_EDGE = 0.04, ONSET_ROWS = 4, PERCUSSION_RANGE_LEVEL = 96;
const BLACK_KEY_SHARE = 0.62, REPLICATE = 3; // Texture columns per key, so each key samples one flat colour.
const C = {
  bg: '#0b0919', bgLow: '#120f2a', blackLane: 'rgba(0,0,0,.235)',
  octave: 'rgba(124,92,255,.18)', fifth: 'rgba(124,92,255,.063)',
  beat: 'rgba(157,151,214,.047)', bar: 'rgba(157,151,214,.133)',
  whiteTop: '#f7f5ff', whiteBottom: '#d3cdef', blackTop: '#2e2956', blackBottom: '#0c0a1a',
  kbBase: '#05040f', accent: '#ff4fa3',
};

const isBlack = k => [1, 3, 6, 8, 10].includes(k % 12);
const WHITE_BELOW = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const whiteIndex = k => Math.floor(k / 12) * 7 + WHITE_BELOW[k % 12];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function hsl(h, s, l) { // h in degrees; returns 0..1 rgb
  const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}
const PITCH = Array.from({ length: 12 }, (_, i) => hsl((330 + i * 30) % 360, 0.85, 0.62));
const pitchColor = key => PITCH[key % 12];
const LEFT = [0.31, 0.89, 1], CENTRE = [0.82, 0.72, 1], RIGHT = [1, 0.31, 0.64];
const stereoColor = b => { const t = b / 255; return t < 0.5 ? mix(LEFT, CENTRE, t * 2) : mix(CENTRE, RIGHT, (t - 0.5) * 2); };
const rgb = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

// How a pitched cell is painted: non-premultiplied colour and alpha (spectrumroll.cpp shade()).
function shade(base, level, out) {
  const v = level / 255, edge = clamp((v - (SHOWN_FLOOR - SHOWN_EDGE)) / (2 * SHOWN_EDGE), 0, 1);
  if (edge <= 0) { out[3] = 0; return; }
  const alpha = edge * edge * (3 - 2 * edge), loud = clamp((v - SHOWN_FLOOR) / (1 - SHOWN_FLOOR), 0, 1);
  const t = clamp((loud - 0.7) / 0.3, 0, 1), glow = t * t * (3 - 2 * t) * 0.45;
  for (let i = 0; i < 3; i++) out[i] = Math.min(1, base[i] * (0.55 + 0.45 * loud) + (1 - base[i]) * glow);
  out[3] = alpha;
}
const shownAlpha = (level) => { const o = [0, 0, 0, 0]; shade([0, 0, 0], level, o); return o[3]; };

export class Roll {
  constructor(canvas, grid) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.g = grid;
    this.fall = 1.0;           // Seconds visible ahead of the rail (FallingView starts at 1.0).
    this.colorMode = 'pitch';
    this.showPercussion = true;
    this.textures = {};
    this.first = grid.firstKey;
    this.last = grid.lastKey;
    this.#widenForDrums();
    this.#resizeNeeded = true;
  }
  #resizeNeeded;

  // A strong drum hit widens the keyboard to its octave, as in SpectrumRoll::gridChanged.
  #widenForDrums() {
    const g = this.g;
    for (let b = 0; b < g.bands; b++) for (let r = 0; r < g.rows; r++) {
      if (g.percussion[r * g.bands + b] < PERCUSSION_RANGE_LEVEL) continue;
      const k = g.percussionKey[r * g.bands + b];
      this.first = Math.min(this.first, Math.floor(k / 12) * 12);
      this.last = Math.max(this.last, Math.floor(k / 12) * 12 + 11);
    }
  }

  shownLevel(row, cell) {
    const g = this.g, keys = g.keys, before = row >= ONSET_ROWS ? row - ONSET_ROWS : 0;
    const level = g.level[row * keys + cell], earlier = g.level[before * keys + cell];
    const rise = level > earlier ? level - earlier : 0;
    return Math.min(255, level + (rise >> 1));
  }
  #drumDrawn(row, band) {
    const g = this.g, key = g.percussionKey[row * g.bands + band];
    if (key < g.keyBase || key >= g.keyBase + g.keys) return false;
    return g.percussion[row * g.bands + band] >= PERCUSSION_RANGE_LEVEL || (key >= g.firstKey && key <= g.lastKey);
  }

  #texture(mode) {
    const cacheKey = mode + (this.showPercussion ? '+p' : '');
    if (this.textures[cacheKey]) return this.textures[cacheKey];
    const g = this.g, keys = g.keys, W = keys * REPLICATE;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = g.rows;
    const image = new ImageData(W, g.rows), px = image.data, cell = [0, 0, 0, 0];
    const R = new Float32Array(keys), G = new Float32Array(keys), B = new Float32Array(keys), A = new Float32Array(keys);
    for (let row = 0; row < g.rows; row++) {
      for (let c = 0; c < keys; c++) {
        const base = mode === 'stereo' ? stereoColor(g.balance[row * keys + c]) : pitchColor(g.keyBase + c);
        shade(base, this.shownLevel(row, c), cell);
        R[c] = cell[0] * cell[3]; G[c] = cell[1] * cell[3]; B[c] = cell[2] * cell[3]; A[c] = cell[3]; // premultiplied
      }
      for (let band = 0; band < (this.showPercussion ? g.bands : 0); band++) {
        if (!this.#drumDrawn(row, band)) continue;
        const key = g.percussionKey[row * g.bands + band], c = key - g.keyBase;
        const alpha = clamp((g.percussion[row * g.bands + band] / 255 - 0.12) / 0.75, 0, 1), glow = alpha * 0.25;
        const base = mode === 'stereo' ? stereoColor(128) : pitchColor(key);
        R[c] = Math.max(R[c], (base[0] + (1 - base[0]) * glow) * alpha);
        G[c] = Math.max(G[c], (base[1] + (1 - base[1]) * glow) * alpha);
        B[c] = Math.max(B[c], (base[2] + (1 - base[2]) * glow) * alpha);
        A[c] = Math.max(A[c], alpha);
      }
      for (let c = 0; c < keys; c++) {
        // Rows are stored bottom-up, later time higher, as they appear on screen.
        const a = A[c], o = ((g.rows - 1 - row) * W + c * REPLICATE) * 4;
        for (let r = 0; r < REPLICATE; r++) {
          px[o + r * 4] = a ? (R[c] / a) * 255 : 0; px[o + r * 4 + 1] = a ? (G[c] / a) * 255 : 0;
          px[o + r * 4 + 2] = a ? (B[c] / a) * 255 : 0; px[o + r * 4 + 3] = a * 255;
        }
      }
    }
    canvas.getContext('2d').putImageData(image, 0, 0);
    return (this.textures[cacheKey] = canvas);
  }

  setColorMode(mode) { this.colorMode = mode; }
  setPercussion(on) { this.showPercussion = on; }
  setFall(seconds) { this.fall = clamp(seconds, 0.25, 4); }

  resize(cssW, cssH, dpr) {
    this.w = cssW; this.h = cssH; this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr); this.canvas.height = Math.round(cssH * dpr);
    this.kbH = clamp(cssH * 0.16, 64, 120);
    this.hitY = cssH - this.kbH;
    this.whites = whiteIndex(this.last) - whiteIndex(this.first) + 1;
    this.whiteW = cssW / Math.max(1, this.whites);
    this.#buildStatic();
  }
  get pps() { return this.hitY / this.fall; }

  keyRect(key, top, bottom) {
    const w = this.whiteW;
    if (!isBlack(key)) return { x: (whiteIndex(key) - whiteIndex(this.first)) * w, y: top, w, h: bottom - top };
    const narrow = w * BLACK_KEY_SHARE, centre = (whiteIndex(key - 1) - whiteIndex(this.first) + 1) * w;
    return { x: centre - narrow / 2, y: top, w: narrow, h: bottom - top };
  }

  #buildStatic() {
    const c = (this.staticLayer = document.createElement('canvas'));
    c.width = this.canvas.width; c.height = this.canvas.height;
    const x = c.getContext('2d');
    x.scale(this.dpr, this.dpr);
    const grad = x.createLinearGradient(0, 0, 0, this.hitY);
    grad.addColorStop(0, C.bg); grad.addColorStop(1, C.bgLow);
    x.fillStyle = C.bg; x.fillRect(0, 0, this.w, this.h);
    x.fillStyle = grad; x.fillRect(0, 0, this.w, this.hitY);
    for (let k = this.first; k <= this.last; k++) {
      const r = this.keyRect(k, 0, this.hitY);
      if (isBlack(k)) { x.fillStyle = C.blackLane; x.fillRect(r.x, 0, r.w, this.hitY); }
      else if (k !== this.first && (k % 12 === 0 || k % 12 === 5)) { x.fillStyle = k % 12 ? C.fifth : C.octave; x.fillRect(r.x - 0.5, 0, 1, this.hitY); }
    }
  }

  // Keys lit by what is under the rail at time `view` (SpectrumRoll::buildKeys).
  #lit(view) {
    const g = this.g, lit = new Map();
    const at = clamp(view / g.hop, 0, g.rows - 1), row = Math.floor(at), next = Math.min(row + 1, g.rows - 1), blend = at - row;
    const levelOf = k => (k < g.keyBase || k >= g.keyBase + g.keys) ? 0
      : (g.level[row * g.keys + k - g.keyBase] * (1 - blend) + g.level[next * g.keys + k - g.keyBase] * blend) / 255;
    for (let k = this.first; k <= this.last; k++) {
      if (k < g.keyBase || k >= g.keyBase + g.keys) continue;
      const cell = k - g.keyBase;
      const drawn = shownAlpha(this.shownLevel(row, cell)) * (1 - blend) + shownAlpha(this.shownLevel(next, cell)) * blend;
      if (drawn <= 0) continue;
      const level = levelOf(k), peak = level > levelOf(k - 1) && level >= levelOf(k + 1);
      const strength = clamp(0.35 + (level - SHOWN_FLOOR) / (1 - SHOWN_FLOOR), 0, 1) * (peak ? 1 : 0.45);
      const base = this.colorMode === 'stereo' ? stereoColor(g.balance[(blend < 0.5 ? row : next) * g.keys + cell]) : pitchColor(k);
      lit.set(k, { color: base, strength, opacity: drawn });
    }
    for (let b = 0; b < (this.showPercussion ? g.bands : 0); b++) {
      for (const [r, w] of [[row, 1 - blend], [next, blend]]) {
        const k = g.percussionKey[r * g.bands + b];
        if (k < this.first || k > this.last || !this.#drumDrawn(r, b) || w < 0.001) continue;
        const level = g.percussion[r * g.bands + b] * w;
        const alpha = clamp((g.percussion[r * g.bands + b] / 255 - 0.12) / 0.75, 0, 1) * w;
        if (alpha <= 0) continue;
        const strength = clamp((level / 255 - 0.12) / 0.88, 0, 1), cur = lit.get(k);
        if (cur && cur.strength >= strength) { cur.opacity = Math.max(cur.opacity, alpha); continue; }
        lit.set(k, { color: this.colorMode === 'stereo' ? stereoColor(128) : pitchColor(k), strength, opacity: Math.max(cur?.opacity ?? 0, alpha) });
      }
    }
    return lit;
  }

  #rr(x, y, r, w, h, rad) {
    x.beginPath();
    if (x.roundRect) x.roundRect(r, y, w, h, rad); else x.rect(r, y, w, h);
  }

  render(view) {
    const x = this.ctx, g = this.g, dpr = this.dpr, hit = this.hitY, pps = this.pps;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.drawImage(this.staticLayer, 0, 0);
    x.setTransform(dpr, 0, 0, dpr, 0, 0);

    // A line a second (every fifth stronger) to follow, since the sound has no beat of its own.
    const dense = pps < 14;
    for (let s = Math.ceil(view); s <= view + this.fall; s++) {
      const strong = s % 5 === 0;
      if (!strong && dense) continue;
      x.fillStyle = strong ? C.bar : C.beat;
      x.fillRect(0, hit - (s - view) * pps - 0.5, this.w, 1);
    }

    // The bars: the visible slice of the texture, a lane per key. Past the stream's end there is nothing.
    const tex = this.#texture(this.colorMode);
    const u0 = view / g.hop + 0.5, u1 = (view + this.fall) / g.hop + 0.5;
    const s0 = clamp(u0, 0, g.rows), s1 = clamp(u1, 0, g.rows);
    if (s1 > s0) {
      const yBottom = hit - ((s0 - 0.5) * g.hop - view) * pps, yTop = hit - ((s1 - 0.5) * g.hop - view) * pps;
      const trim = this.whiteW * BLACK_KEY_SHARE / 2;
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'low';
      for (let k = Math.max(this.first, g.keyBase); k <= Math.min(this.last, g.keyBase + g.keys - 1); k++) {
        const r = this.keyRect(k, 0, 1);
        let left = r.x, right = r.x + r.w;
        if (!isBlack(k)) { if (k > this.first && isBlack(k - 1)) left += trim; if (k < this.last && isBlack(k + 1)) right -= trim; }
        left += 0.75; right -= 0.75;
        x.drawImage(tex, (k - g.keyBase) * REPLICATE + 1, g.rows - s1, 1, s1 - s0, left, yTop, right - left, yBottom - yTop);
      }
    }
    // The future comes out of the dark at the top instead of being cut off.
    const fade = x.createLinearGradient(0, 0, 0, Math.min(56, hit / 4));
    fade.addColorStop(0, C.bg); fade.addColorStop(1, 'rgba(11,9,25,0)');
    x.fillStyle = fade; x.fillRect(0, 0, this.w, Math.min(56, hit / 4));

    this.#keyboard(x, this.#lit(view));
  }

  #keyboard(x, lit) {
    const top = this.hitY, h = this.kbH, bottom = top + h;
    x.fillStyle = C.kbBase; x.fillRect(0, top, this.w, h);
    const tint = l => 0.3 + 0.7 * clamp(l.opacity, 0, 1);
    const lighten = (c, f) => c.map(v => Math.min(1, v + (1 - v) * f)), darken = (c, f) => c.map(v => v * (1 - f));
    const vgrad = (y0, y1, a, b) => { const gr = x.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, a); gr.addColorStop(1, b); return gr; };
    const white = vgrad(top, bottom, C.whiteTop, C.whiteBottom), black = vgrad(top, top + h * BLACK_KEY_SHARE, C.blackTop, C.blackBottom);
    for (let k = this.first; k <= this.last; k++) {
      if (isBlack(k)) continue;
      const r = this.keyRect(k, top - 1.5, bottom - 1.5), l = lit.get(k);
      if (!l) { x.fillStyle = white; this.#rr(x, r.y, r.x + 0.75, r.w - 1.5, r.h, 4); x.fill(); continue; }
      const t = tint(l), top2 = mix([0.969, 0.961, 1], darken(l.color, 0.2), t), bot2 = mix([0.827, 0.804, 0.937], lighten(l.color, 0.2 + 0.2 * l.strength), t);
      x.fillStyle = vgrad(top, bottom, rgb(top2), rgb(bot2));
      this.#rr(x, r.y, r.x + 0.75, r.w - 1.5, r.h - 2, 4); x.fill();
    }
    x.fillStyle = vgrad(top, top + 14, 'rgba(0,0,0,.47)', 'rgba(0,0,0,0)'); x.fillRect(0, top, this.w, 14);
    for (let k = this.first; k <= this.last; k++) {
      if (!isBlack(k)) continue;
      const r = this.keyRect(k, top - 1.5, top + h * BLACK_KEY_SHARE), l = lit.get(k);
      if (!l) { x.fillStyle = black; this.#rr(x, r.y, r.x, r.w, r.h, 3); x.fill(); continue; }
      const t = tint(l), a = mix([0.18, 0.16, 0.34], darken(l.color, 0.4), t), b = mix([0.047, 0.039, 0.102], lighten(l.color, 0.1 + 0.1 * l.strength), t);
      x.fillStyle = vgrad(top, top + h * BLACK_KEY_SHARE, rgb(a), rgb(b));
      this.#rr(x, r.y, r.x, r.w, r.h - 2, 3); x.fill();
    }
    // Octave names on the C keys (KeyLabels.qml).
    if (this.whiteW >= 10) {
      x.font = `600 ${Math.min(10, this.whiteW * 0.62)}px Figtree, system-ui, sans-serif`;
      x.fillStyle = '#6f68a8'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
      for (let k = this.first; k <= this.last; k++) {
        if (k % 12 !== 0) continue;
        const r = this.keyRect(k, 0, 1);
        x.fillText(`C${Math.floor(k / 12) - 1}`, r.x + r.w / 2, this.h - 6);
      }
    }
    // The rail the notes land on, and a bloom where each lands.
    x.save();
    x.shadowColor = C.accent; x.shadowBlur = 10; x.fillStyle = C.accent; x.fillRect(0, top - 1.5, this.w, 3);
    x.restore();
    for (const [k, l] of lit) {
      const r = this.keyRect(k, top - 2, top + 2), t = tint(l);
      x.save();
      x.shadowColor = rgb(l.color, (0.35 + 0.5 * l.strength) * t); x.shadowBlur = 16 + 10 * l.strength;
      x.fillStyle = rgb(lighten(l.color, 0.4), t);
      this.#rr(x, r.y, r.x + 1, r.w - 2, 4, 2); x.fill();
      x.restore();
    }
  }
}

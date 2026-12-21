// The falling roll, ported from the app's SpectrumRoll (gui/spectrumroll.cpp, gui/shapes.hpp).
// The grid becomes one small texture (a column per key, a row per 10 ms); each frame draws the visible slice of it
// into a lane per key, then the keyboard with its lit keys. shownLevel, the 0.5 floor and 0.04 edge come from
// src/spectrogram.hpp; colours and proportions from shapes.hpp.
import { FallingView, BLACK_KEY_SHARE, isBlack, clamp, mix, hsl } from './falling.js';

const SHOWN_FLOOR = 0.5, SHOWN_EDGE = 0.04, ONSET_ROWS = 4, PERCUSSION_RANGE_LEVEL = 96;
const REPLICATE = 3; // Texture columns per key, so each key samples one flat colour.
// The texture is kept in slices of this many rows (10 ms each). One canvas for a whole song would be taller than a GPU
// texture may be (Safari then draws it on the CPU, at a few frames a second, or not at all).
const SLICE = 4096;

const PITCH = Array.from({ length: 12 }, (_, i) => hsl((330 + i * 30) % 360, 0.85, 0.62));
const pitchColor = key => PITCH[key % 12];
const LEFT = [0.31, 0.89, 1], CENTRE = [0.82, 0.72, 1], RIGHT = [1, 0.31, 0.64];
const stereoColor = b => { const t = b / 255; return t < 0.5 ? mix(LEFT, CENTRE, t * 2) : mix(CENTRE, RIGHT, (t - 0.5) * 2); };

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

export class Roll extends FallingView {
  constructor(canvas, grid) {
    super(canvas);
    this.g = grid;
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

  // The texture as slices: texture row y (0 at the top, the stream's end) is row y % SLICE of slice y / SLICE.
  #texture(mode) {
    const cacheKey = mode + (this.showPercussion ? '+p' : '');
    if (this.textures[cacheKey]) return this.textures[cacheKey];
    const g = this.g, keys = g.keys, W = keys * REPLICATE;
    const images = Array.from({ length: Math.ceil(g.rows / SLICE) }, (_, i) => new ImageData(W, Math.min(SLICE, g.rows - i * SLICE)));
    const cell = [0, 0, 0, 0];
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
        const y = g.rows - 1 - row, px = images[Math.floor(y / SLICE)].data;
        const a = A[c], o = ((y % SLICE) * W + c * REPLICATE) * 4;
        for (let r = 0; r < REPLICATE; r++) {
          px[o + r * 4] = a ? (R[c] / a) * 255 : 0; px[o + r * 4 + 1] = a ? (G[c] / a) * 255 : 0;
          px[o + r * 4 + 2] = a ? (B[c] / a) * 255 : 0; px[o + r * 4 + 3] = a * 255;
        }
      }
    }
    const slices = images.map(image => {
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = image.height;
      canvas.getContext('2d').putImageData(image, 0, 0);
      return canvas;
    });
    return (this.textures[cacheKey] = { slices, W, rows: g.rows });
  }

  // Texture rows top..bottom (top < bottom) as one image: the slice that holds them, or else a copy of them, whole
  // pixels unscaled, into a working canvas. Returns the image and the texture row its first row is.
  #rows(tex, top, bottom) {
    const first = Math.floor(top / SLICE);
    if (bottom <= (first + 1) * SLICE) return { image: tex.slices[first], base: first * SLICE };
    const key = `${top}:${bottom}`;
    // A few are kept, as a repeat preview draws more than one span a frame.
    this.windows ??= [];
    const kept = this.windows.findIndex(w => w.tex === tex && w.key === key);
    if (kept >= 0) { this.window = this.windows[kept]; return { image: this.window.canvas, base: top }; }
    {
      const canvas = this.windows.length >= 3 ? this.windows.shift().canvas : document.createElement('canvas');
      canvas.width = tex.W; canvas.height = bottom - top; // Also clears it.
      const x = canvas.getContext('2d');
      x.imageSmoothingEnabled = false;
      for (let i = first; i * SLICE < bottom; i++) {
        const a = Math.max(top, i * SLICE), b = Math.min(bottom, (i + 1) * SLICE);
        x.drawImage(tex.slices[i], 0, a - i * SLICE, tex.W, b - a, 0, a - top, tex.W, b - a);
      }
      this.window = { canvas, tex, key };
      this.windows.push(this.window);
    }
    return { image: this.window.canvas, base: top };
  }

  setColorMode(mode) { this.colorMode = mode; }
  setPercussion(on) { this.showPercussion = on; }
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

  render(view) {
    const x = this.ctx, dpr = this.dpr;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.drawImage(this.staticLayer, 0, 0);
    x.setTransform(dpr, 0, 0, dpr, 0, 0);

    // A line a second (every fifth stronger) to follow, since the sound has no beat of its own, and the loop; then the
    // bars. With Repeat on, past the repeat point the repeated span comes again (spans() in falling.js).
    const tex = this.#texture(this.colorMode), spans = this.spans(view);
    for (const span of spans) this.drawGuides(x, view, span, { lines: true });
    for (const span of spans) this.#bars(x, tex, view, span);
    this.drawFade(x);
    this.drawKeyboard(x, this.#lit(view));
  }

  // The bars of one span: the visible slice of the texture, a lane per key. Past the stream's end there is nothing.
  #bars(x, tex, view, span) {
    const g = this.g;
    const t0 = Math.max(span.first, (view - span.offset) / span.scale), t1 = Math.min(span.last, (view + this.fall - span.offset) / span.scale);
    const s0 = clamp(t0 / g.hop + 0.5, 0, g.rows), s1 = clamp(t1 / g.hop + 0.5, 0, g.rows);
    if (s1 > s0) {
      const yBottom = this.spanY(span, (s0 - 0.5) * g.hop, view), yTop = this.spanY(span, (s1 - 0.5) * g.hop, view);
      const trim = this.whiteW * BLACK_KEY_SHARE / 2;
      // The rows drawn and two more on each side, so smoothing reads the same neighbours as from one whole texture.
      const { image, base } = this.#rows(tex, Math.max(0, Math.floor(g.rows - s1) - 2), Math.min(g.rows, Math.ceil(g.rows - s0) + 2));
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'low';
      for (let k = Math.max(this.first, g.keyBase); k <= Math.min(this.last, g.keyBase + g.keys - 1); k++) {
        const r = this.keyRect(k, 0, 1);
        let left = r.x, right = r.x + r.w;
        if (!isBlack(k)) { if (k > this.first && isBlack(k - 1)) left += trim; if (k < this.last && isBlack(k + 1)) right -= trim; }
        left += 0.75; right -= 0.75;
        x.drawImage(image, (k - g.keyBase) * REPLICATE + 1, g.rows - s1 - base, 1, s1 - s0, left, yTop, right - left, yBottom - yTop);
      }
    }
  }
}

// What every falling roll shares, as the app's FallingView (gui/fallingview.cpp) and gui/shapes.hpp: the key layout,
// the lanes behind the notes, the fade at the top, and the keyboard with its rail and lit keys. A roll extends
// FallingView and draws its own notes between the lanes and the keyboard.
export const BLACK_KEY_SHARE = 0.62;
export const C = {
  bg: '#0b0919', bgLow: '#120f2a', blackLane: 'rgba(0,0,0,.235)',
  octave: 'rgba(124,92,255,.18)', fifth: 'rgba(124,92,255,.063)',
  beat: 'rgba(157,151,214,.047)', bar: 'rgba(157,151,214,.133)',
  whiteTop: '#f7f5ff', whiteBottom: '#d3cdef', blackTop: '#2e2956', blackBottom: '#0c0a1a',
  kbBase: '#05040f', accent: '#ff4fa3',
};

export const isBlack = k => [1, 3, 6, 8, 10].includes(k % 12);
const WHITE_BELOW = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
export const whiteIndex = k => Math.floor(k / 12) * 7 + WHITE_BELOW[k % 12];
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export function hsl(h, s, l) { // h in degrees; returns 0..1 rgb
  const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}
export const rgb = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

export class FallingView {
  // `first` and `last` are the keys shown, set by the roll before the first resize.
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.fall = 1.0;           // Seconds visible ahead of the rail (FallingView starts at 1.0).
  }

  setFall(seconds) { this.fall = clamp(seconds, 0.25, 4); }

  resize(cssW, cssH, dpr) {
    this.w = cssW; this.h = cssH; this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr); this.canvas.height = Math.round(cssH * dpr);
    this.kbH = clamp(cssH * 0.16, 64, 120);
    this.hitY = cssH - this.kbH;
    this.whites = whiteIndex(this.last) - whiteIndex(this.first) + 1;
    this.whiteW = cssW / Math.max(1, this.whites);
    this.buildStatic();
  }
  get pps() { return this.hitY / this.fall; }

  keyRect(key, top, bottom) {
    const w = this.whiteW;
    if (!isBlack(key)) return { x: (whiteIndex(key) - whiteIndex(this.first)) * w, y: top, w, h: bottom - top };
    const narrow = w * BLACK_KEY_SHARE, centre = (whiteIndex(key - 1) - whiteIndex(this.first) + 1) * w;
    return { x: centre - narrow / 2, y: top, w: narrow, h: bottom - top };
  }

  // The lanes behind the notes, drawn once per size into staticLayer.
  buildStatic() {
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

  roundRect(x, y, r, w, h, rad) {
    x.beginPath();
    if (x.roundRect) x.roundRect(r, y, w, h, rad); else x.rect(r, y, w, h);
  }

  // The future comes out of the dark at the top instead of being cut off.
  drawFade(x) {
    const hit = this.hitY;
    const fade = x.createLinearGradient(0, 0, 0, Math.min(56, hit / 4));
    fade.addColorStop(0, C.bg); fade.addColorStop(1, 'rgba(11,9,25,0)');
    x.fillStyle = fade; x.fillRect(0, 0, this.w, Math.min(56, hit / 4));
  }

  // The keyboard, its octave names, the rail and the lit keys. `lit` maps a key to { color (0..1 rgb), strength,
  // opacity }, both 0..1: how hard it is lit and how much of it shows.
  drawKeyboard(x, lit) {
    const top = this.hitY, h = this.kbH, bottom = top + h;
    x.fillStyle = C.kbBase; x.fillRect(0, top, this.w, h);
    const tint = l => 0.3 + 0.7 * clamp(l.opacity, 0, 1);
    const lighten = (c, f) => c.map(v => Math.min(1, v + (1 - v) * f)), darken = (c, f) => c.map(v => v * (1 - f));
    const vgrad = (y0, y1, a, b) => { const gr = x.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, a); gr.addColorStop(1, b); return gr; };
    const white = vgrad(top, bottom, C.whiteTop, C.whiteBottom), black = vgrad(top, top + h * BLACK_KEY_SHARE, C.blackTop, C.blackBottom);
    for (let k = this.first; k <= this.last; k++) {
      if (isBlack(k)) continue;
      const r = this.keyRect(k, top - 1.5, bottom - 1.5), l = lit.get(k);
      if (!l) { x.fillStyle = white; this.roundRect(x, r.y, r.x + 0.75, r.w - 1.5, r.h, 4); x.fill(); continue; }
      const t = tint(l), top2 = mix([0.969, 0.961, 1], darken(l.color, 0.2), t), bot2 = mix([0.827, 0.804, 0.937], lighten(l.color, 0.2 + 0.2 * l.strength), t);
      x.fillStyle = vgrad(top, bottom, rgb(top2), rgb(bot2));
      this.roundRect(x, r.y, r.x + 0.75, r.w - 1.5, r.h - 2, 4); x.fill();
    }
    x.fillStyle = vgrad(top, top + 14, 'rgba(0,0,0,.47)', 'rgba(0,0,0,0)'); x.fillRect(0, top, this.w, 14);
    for (let k = this.first; k <= this.last; k++) {
      if (!isBlack(k)) continue;
      const r = this.keyRect(k, top - 1.5, top + h * BLACK_KEY_SHARE), l = lit.get(k);
      if (!l) { x.fillStyle = black; this.roundRect(x, r.y, r.x, r.w, r.h, 3); x.fill(); continue; }
      const t = tint(l), a = mix([0.18, 0.16, 0.34], darken(l.color, 0.4), t), b = mix([0.047, 0.039, 0.102], lighten(l.color, 0.1 + 0.1 * l.strength), t);
      x.fillStyle = vgrad(top, top + h * BLACK_KEY_SHARE, rgb(a), rgb(b));
      this.roundRect(x, r.y, r.x, r.w, r.h - 2, 3); x.fill();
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
      this.roundRect(x, r.y, r.x + 1, r.w - 2, 4, 2); x.fill();
      x.restore();
    }
  }
}

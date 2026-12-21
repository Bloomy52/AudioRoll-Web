// Web Audio playback of the same PCM that was analyzed, so sound and roll always match.
import { FADE_OUT_SECONDS } from './config.js';

// A silent looping <audio> element makes iOS treat the page as media, so the ring/silent switch does not mute it.
// One second of 8 kHz mono silence, built here so no data is fetched and none is embedded.
function silenceUrl() {
  const n = 8000, b = new DataView(new ArrayBuffer(44 + n * 2));
  const tag = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); tag(8, 'WAVEfmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  tag(36, 'data'); b.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}

// iOS takes the audio away when the app goes to the background or the phone sleeps ("interrupted"), and afterwards a
// context may never resume, or may say it is running while its clock stands still. So a resume is given this long, a
// clock that stops for this long while playing counts as stopped, and either way the context is dropped: the next play
// (a tap, which iOS requires) builds a new one. The decoded audio is kept.
const RESUME_WAIT_MS = 1500, STALL_MS = 1000;

export class Player extends EventTarget {
  #starting = null; // A token while play() waits for the audio context, so a second call cannot start a second source.
  #clock = 0; #clockAt = 0; // The context's clock when it last moved, and when that was (performance.now()).
  #repeat = false;
  #looping = false;  // Whether the playing source repeats (its own loop points), so it never ends by itself.
  #listened = 0;     // Seconds listened to when paused or at the last start, counting every pass of a loop.

  // `loop` is the sound's loop, { start, end } in frames (end exclusive), or null. `limit` caps how long one listen
  // lasts, every pass of a repeat counted: past it the sound fades out and ends, repeating or not.
  constructor(pcm, rate, { fadeOut = false, loop = null, limit = Infinity } = {}) {
    super();
    this.rate = rate;
    this.frames = pcm.length / 2;
    this.duration = this.frames / rate;
    this.fadeOut = fadeOut;
    this.loop = loop && loop.end > loop.start && loop.end <= this.frames ? { start: loop.start / rate, end: loop.end / rate } : null;
    this.limit = limit;
    this.limited = false; // Whether the last end came from the limit.
    this.offset = 0;          // Position when paused or at the moment of the last start.
    this.startedAt = 0;       // ctx.currentTime when playing began.
    this.playing = false;
    this.pcm = pcm;
    this.ctx = null;
    this.buffer = null;
    this.volume = 0.8; // The app's starting volume.
    this.level = 1;    // Auto volume and anti-clipping, as one gain.
    // Back from the background: a context iOS left interrupted is dropped, so the next tap starts cleanly.
    this.onVisible = () => {
      if (!document.hidden && !this.playing && this.ctx && !['running', 'suspended'].includes(this.ctx.state)) this.#drop();
    };
    document.addEventListener('visibilitychange', this.onVisible);
  }

  // What a repeat plays again, as the app's PcmDevice: the loop, or the whole sound when it has none.
  get repeatStart() { return this.loop ? this.loop.start : 0; }
  get repeatEnd() { return this.loop ? this.loop.end : this.duration; }

  // Repeat, as the app's: playback goes back to the loop start at the loop end (the start of the sound without a
  // loop), and with it on nothing past the loop end is played. Switching it while playing takes effect at once.
  get repeat() { return this.#repeat; }
  set repeat(on) {
    if (on === this.#repeat) return;
    this.#repeat = on;
    if (!this.playing || !this.src) return;
    const position = this.position, listened = this.listened;
    if (on && position >= this.repeatEnd - 0.005) { this.seek(this.repeatStart, { keepListened: true }); return; }
    this.#anchor(position, listened);
    this.#looping = on;
    this.src.loop = on;
    if (on) { this.src.loopStart = this.repeatStart; this.src.loopEnd = this.repeatEnd; }
    this.#schedule();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.value = v * this.level;
  }

  setLevel(level) {
    this.level = level;
    this.setVolume(this.volume);
  }

  // An audio context and its nodes. The AudioBuffer is made once and kept for any later context.
  #build() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* unsupported */ }
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    if (!this.silent) { this.silent = new Audio(silenceUrl()); this.silent.loop = true; }
    this.gain = this.ctx.createGain();   // The end-of-clip fade.
    this.master = this.ctx.createGain(); // The volume slider.
    this.master.gain.value = this.volume * this.level;
    this.gain.connect(this.master);
    this.master.connect(this.ctx.destination);
    if (!this.buffer) {
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: this.frames, sampleRate: this.rate });
      const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
      for (let i = 0; i < this.frames; i++) { l[i] = this.pcm[i * 2] / 32768; r[i] = this.pcm[i * 2 + 1] / 32768; }
      this.buffer = buffer;
      this.pcm = null; // The AudioBuffer holds the audio now.
    }
  }

  // Forgets the context (interrupted, closed, or its clock stopped); the next unlock builds a new one.
  #drop() {
    const ctx = this.ctx;
    this.ctx = this.gain = this.master = null;
    ctx?.close().catch(() => {});
  }

  // Must run inside the user's tap: resumes the context and unlocks iOS audio.
  async unlock() {
    if (this.ctx && ['interrupted', 'closed'].includes(this.ctx.state)) this.#drop();
    if (!this.ctx) this.#build();
    this.silent?.play().catch(() => {});
    if (this.ctx.state === 'running') return;
    const ctx = this.ctx;
    const resumed = await Promise.race([
      ctx.resume().then(() => true, () => false),
      new Promise(resolve => setTimeout(() => resolve(false), RESUME_WAIT_MS)),
    ]);
    if (!resumed || ctx.state !== 'running') {
      if (this.ctx === ctx) this.#drop();
      throw new Error('The audio could not start. Tap play again.');
    }
  }

  // Where the sound is `elapsed` seconds after the last start: past the repeat point of a repeating source, back
  // round the loop.
  #at(elapsed) {
    let at = this.offset + elapsed;
    const start = this.repeatStart, end = this.repeatEnd;
    if (this.#looping && at >= end && end > start) at = start + ((at - end) % (end - start));
    return Math.max(0, Math.min(this.duration, at));
  }

  get position() {
    if (!this.playing) return this.offset;
    return this.#at(this.ctx.currentTime - this.startedAt);
  }

  // Seconds listened to since the sound was last started from a chosen place, every pass of a loop counted.
  get listened() {
    return this.#listened + (this.playing ? this.ctx.currentTime - this.startedAt : 0);
  }

  // What is coming out of the speakers now: the clock minus the output's latency, so the picture lines up with the sound.
  get heard() {
    if (!this.playing) return this.offset;
    const latency = this.ctx.outputLatency || this.ctx.baseLatency || 0;
    return this.#at(this.ctx.currentTime - this.startedAt - latency);
  }

  // Makes `position` and `listened` the values at this moment of the context's clock.
  #anchor(position, listened) {
    this.offset = position;
    this.#listened = listened;
    this.startedAt = this.ctx.currentTime;
  }

  // The fade to silence: at the end of a clip that was cut short, and wherever the listening limit falls.
  #schedule() {
    const now = this.ctx.currentTime, g = this.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(1, now);
    let end = Infinity;
    if (this.fadeOut && !this.#looping) end = now + (this.duration - this.offset);
    if (Number.isFinite(this.limit)) end = Math.min(end, now + (this.limit - this.#listened));
    if (!Number.isFinite(end)) return;
    g.setValueAtTime(1, Math.max(now, end - FADE_OUT_SECONDS));
    g.linearRampToValueAtTime(0, Math.max(now, end));
  }

  async play() {
    if (this.playing || this.#starting) return;
    const token = this.#starting = {};
    try { await this.unlock(); } catch (e) { if (this.#starting === token) this.#starting = null; throw e; }
    if (this.#starting !== token) return; // Paused or destroyed while waiting.
    this.#starting = null;
    if (this.#listened >= this.limit - 0.05) { this.offset = 0; this.#listened = 0; } // A listen that ran out starts over.
    if (this.#repeat && this.offset >= this.repeatEnd - 0.005) this.offset = this.repeatStart;
    // At the end: from the start again, a new listen with the whole of the limit.
    if (this.offset >= this.duration - 0.05) { this.offset = 0; this.#listened = 0; }
    this.limited = false;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    this.#looping = this.#repeat && this.repeatEnd > this.repeatStart;
    if (this.#looping) { src.loop = true; src.loopStart = this.repeatStart; src.loopEnd = this.repeatEnd; }
    src.connect(this.gain);
    src.onended = () => { if (this.src === src && this.playing && this.position >= this.duration - 0.05) this.#finish(); };
    const now = this.ctx.currentTime;
    src.start(0, this.offset);
    this.src = src;
    this.startedAt = now;
    this.#clock = now; this.#clockAt = performance.now();
    this.playing = true;
    this.#schedule();
    this.dispatchEvent(new Event('state'));
  }

  pause() {
    this.#starting = null; // Cancels a start still waiting on the unlock.
    if (!this.playing) return;
    this.#listened = this.listened;
    this.offset = this.position;
    this.#stop();
    this.dispatchEvent(new Event('state'));
  }

  // A seek starts a new listen there, unless `keepListened`.
  seek(seconds, { keepListened = false } = {}) {
    const was = this.playing;
    const listened = this.listened;
    if (was) { this.offset = this.position; this.#stop(); }
    this.offset = Math.max(0, Math.min(this.duration, seconds));
    this.#listened = keepListened ? listened : this.offset;
    if (was) this.play(); else this.dispatchEvent(new Event('state'));
  }

  #stop() {
    this.playing = false;
    this.#looping = false;
    try { this.src.onended = null; this.src.stop(); } catch { /* already stopped */ }
    this.src = null;
    this.silent?.pause();
  }

  // The end of the sound, or of the listening limit (`limited`).
  #finish(limited = false) {
    if (this.#repeat && !limited) { // A source that did not repeat by itself: back to the repeat point.
      const listened = this.listened;
      this.#stop();
      this.offset = this.repeatStart;
      this.#listened = listened;
      this.play();
      return;
    }
    this.limited = limited;
    this.#listened = this.listened;
    this.offset = limited ? this.position : this.duration;
    this.#stop();
    this.dispatchEvent(new Event('ended'));
    this.dispatchEvent(new Event('state'));
  }

  // Called each frame; the source's onended can lag, so the end is also detected from the clock. A clock that stopped
  // while playing (iOS after an interruption) stops playback where it was, and drops the context.
  tick() {
    if (!this.playing) return;
    const t = this.ctx.currentTime, now = performance.now();
    if (t !== this.#clock) { this.#clock = t; this.#clockAt = now; }
    else if (now - this.#clockAt > STALL_MS) {
      this.#listened = this.listened;
      this.offset = this.position;
      this.#stop();
      this.#drop();
      this.dispatchEvent(new Event('state'));
      return;
    }
    if (this.listened >= this.limit - 0.005) this.#finish(true);
    else if (!this.#looping && this.position >= this.duration - 0.005) this.#finish();
  }

  destroy() {
    this.#starting = null;
    if (this.playing) this.#stop();
    this.#drop();
    document.removeEventListener('visibilitychange', this.onVisible);
  }
}

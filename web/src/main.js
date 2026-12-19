import { MIN_SECONDS, MAX_SECONDS, LOCKED_MODES, RELEASES_URL, CORE_VERSION } from './config.js';
import { decode, DecodeError } from './decode.js';
import { analyze } from './analyze.js';
import { Roll } from './roll.js';
import { Player } from './player.js';

const $ = id => document.getElementById(id);
const el = Object.fromEntries(['file', 'idle', 'busy', 'error', 'player', 'transport', 'toolbar', 'roll', 'endcard', 'end-title', 'end-note',
  'busy-title', 'busy-note', 'bar', 'bar-fill', 'error-text', 'retry', 'play', 'play-icon', 'stop', 'scrub', 'volume', 'vol-icon',
  'time-now', 'time-total', 'colors', 'percussion', 'hint', 'title', 'facts', 'again', 'another', 'locked-chips', 'core-version']
  .map(id => [id, $(id)]));

const PLAY = 'M8 5v14l11-7z', PAUSE = 'M6 5h4v14H6zM14 5h4v14h-4z';
let player = null, roll = null, raf = 0, job = null, token = 0;
let view = 0, lastFrame = 0, dirty = true, truncated = false, clipSeconds = MIN_SECONDS;

document.querySelectorAll('.min-seconds').forEach(n => (n.textContent = MIN_SECONDS));
el['core-version'].textContent = CORE_VERSION;
for (const name of LOCKED_MODES) {
  const a = document.createElement('a');
  a.className = 'toggle locked'; a.href = RELEASES_URL; a.rel = 'noopener';
  a.title = `${name} is in the app`;
  a.innerHTML = '<svg width="14" height="14" aria-hidden="true"><use href="#i-lock"/></svg>';
  a.append(name);
  el['locked-chips'].append(a);
}

// Theme.clock and Theme.hz from the app: m:ss.d and "44.1 kHz".
const fmt = s => { const t = Math.max(0, s), m = Math.floor(t / 60), r = t - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`; };
const hz = rate => (rate >= 1000 ? `${(rate / 1000).toFixed(rate % 1000 ? 2 : 0)} kHz`.replace(/(\.\d)0 kHz/, '$1 kHz') : `${rate} Hz`);
const baseName = n => n.replace(/\.[^.]+$/, '');
const slide = input => { input.style.setProperty('--p', `${(100 * input.value) / (input.max || 1)}%`); };
const coarse = matchMedia('(pointer: coarse)').matches;
function setHint() { el.hint.textContent = `${Math.round((roll?.fall ?? 1.2) * 1000)} ms ahead · ${coarse ? '' : 'scroll to zoom · '}drag to scrub`; }
function setState(state) {
  document.body.dataset.state = state;
  el.idle.hidden = state !== 'idle';
  el.busy.hidden = state !== 'decoding' && state !== 'analyzing';
  el.error.hidden = state !== 'error';
  const showing = state === 'ready' || state === 'ended';
  el.player.hidden = !showing; el.transport.hidden = !showing;
  el.endcard.hidden = state !== 'ended';
  el.toolbar.hidden = !showing;
  if (state === 'idle' || state === 'error') { el.title.textContent = state === 'idle' ? 'Welcome' : 'Choose a file'; el.facts.textContent = ''; }
  if (showing) layout();
}

// ---- progress -------------------------------------------------------------------------------------------------
let progressTimer = 0;
function startProgress(title, note) {
  clearInterval(progressTimer);
  el['busy-title'].textContent = title; el['busy-note'].textContent = note;
  el.bar.classList.add('indeterminate'); el.bar.removeAttribute('aria-valuenow'); el['bar-fill'].style.width = '';
}
// The analysis has no progress callback, so the bar follows the device-timed estimate and never reaches the end early.
function paceProgress(estimateSeconds) {
  clearInterval(progressTimer);
  const t0 = performance.now(), est = Math.max(1.5, estimateSeconds);
  el.bar.classList.remove('indeterminate');
  const step = () => {
    const x = (performance.now() - t0) / 1000 / est;
    const p = x < 1 ? 0.9 * x : 0.9 + 0.09 * (1 - Math.exp(-(x - 1) * 1.5));
    el['bar-fill'].style.width = `${(p * 100).toFixed(1)}%`;
    el.bar.setAttribute('aria-valuenow', String(Math.round(p * 100)));
  };
  step(); progressTimer = setInterval(step, 200);
  el['busy-note'].textContent = estimateSeconds >= 3 ? `About ${Math.round(estimateSeconds)} seconds on this device. Everything stays here.` : 'Almost there. Everything stays on this device.';
}

// ---- flow -----------------------------------------------------------------------------------------------------
function reset() {
  token++;
  job?.cancel(); job = null;
  cancelAnimationFrame(raf); clearInterval(progressTimer);
  player?.destroy(); player = null; roll = null;
}
function fail(message) { reset(); el['error-text'].textContent = message; setState('error'); }

async function handleFile(file) {
  reset();
  const mine = token;
  try {
    setState('decoding');
    el.title.textContent = baseName(file.name); el.facts.textContent = '';
    startProgress('Reading your file…', 'Everything stays on this device.');
    const { pcm, rate } = await decode(file, MAX_SECONDS);
    if (mine !== token) return;
    const decoded = pcm.length / 2 / rate;
    if (decoded < 1) throw new DecodeError('That clip is too short to show. Try a longer one.');
    setState('analyzing');
    startProgress('Listening to the notes…', 'Timing your device…');
    job = analyze(pcm, rate, (seconds, clip) => { if (mine === token) paceProgress(seconds); });
    const result = await job.promise;
    if (mine !== token) return;
    clipSeconds = result.clipSeconds;
    truncated = clipSeconds >= MAX_SECONDS - 0.05 || decoded > clipSeconds + 0.05;
    clearInterval(progressTimer);
    console.info(`[audioroll] ${rate} Hz, analysis ${result.measured.toFixed(0)} ms for ${clipSeconds.toFixed(1)} s, wasm heap ${result.heapMB} MB`);

    const trimmed = pcm.slice(0, Math.floor(clipSeconds * rate) * 2);
    player = new Player(trimmed, rate, { fadeOut: truncated });
    roll = new Roll(el.roll, result.grid);
    player.addEventListener('state', syncTransport);
    player.addEventListener('ended', () => showEnd());
    el.scrub.max = String(player.duration); el.scrub.value = '0'; slide(el.scrub);
    el['time-total'].textContent = `of ${fmt(player.duration)}`;
    el.facts.textContent = `Audio, ${hz(rate)}, ${fmt(player.duration)}${truncated ? ' (first ' + Math.round(clipSeconds) + ' s of the file)' : ''}`;
    player.setVolume(Number(el.volume.value));
    view = 0; dirty = true; lastFrame = 0;
    el.colors.textContent = 'Colour by pitch'; el.percussion.classList.add('on'); el.percussion.setAttribute('aria-pressed', 'true'); setHint();
    setState('ready');
    syncTransport();
    raf = requestAnimationFrame(frame);
  } catch (e) {
    if (mine !== token) return;
    console.error(e);
    fail(e instanceof DecodeError ? e.message : `That didn't work: ${e.message}`);
  }
}

function showEnd() {
  const cap = Math.round(clipSeconds);
  el['end-title'].textContent = truncated ? `That's ${cap} seconds. Get the full app.` : 'That’s the whole clip. Get the full app.';
  el['end-note'].textContent = truncated ? 'The app analyzes the whole file and has more modes: Fast, AER, lead vocal, MIDI, video export and more.' : 'The app handles whole albums and has more modes.';
  setState('ended');
}

// ---- frame loop -----------------------------------------------------------------------------------------------
function frame(now) {
  raf = requestAnimationFrame(frame);
  if (!roll || !player) return;
  const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0;
  lastFrame = now;
  player.tick();
  const target = player.heard;
  const before = view;
  if (dragging) view = target;
  else if (player.playing) {
    // Step by the frame time and lean on the audio clock, so frames move evenly instead of jittering with it.
    const paced = view + dt, err = target - paced;
    view = Math.abs(err) > 0.1 ? target : paced + err * (1 - Math.exp(-dt / 0.3));
  } else view = Math.abs(target - view) < 1e-4 ? target : view + (target - view) * (1 - Math.exp(-dt * 18));
  if (view !== before || dirty) {
    roll.render(view);
    dirty = false;
    if (!scrubbing) { el.scrub.value = String(player.position); slide(el.scrub); }
    el['time-now'].textContent = fmt(player.position);
  }
}

// ---- sizing ---------------------------------------------------------------------------------------------------
function layout() {
  if (!roll || el.player.hidden) return;
  const r = el.player.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) return;
  roll.resize(Math.round(r.width), Math.round(r.height), Math.min(window.devicePixelRatio || 1, 2));
  el.endcard.style.setProperty('--kb', `${roll.kbH}px`);
  dirty = true;
}
new ResizeObserver(layout).observe(el.player);

// ---- transport ------------------------------------------------------------------------------------------------
function syncTransport() {
  const playing = player?.playing;
  el['play-icon'].setAttribute('href', playing ? '#i-pause' : '#i-play');
  el.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  dirty = true;
}
el.play.addEventListener('click', async () => {
  if (!player) return;
  if (document.body.dataset.state === 'ended') { setState('ready'); player.seek(0); }
  try { player.playing ? player.pause() : await player.play(); } catch (e) { console.error(e); }
});
let scrubbing = false, wasPlaying = false;
el.scrub.addEventListener('pointerdown', () => { scrubbing = true; wasPlaying = player.playing; player.pause(); });
el.scrub.addEventListener('input', () => { slide(el.scrub); player.seek(Number(el.scrub.value)); view = player.position; dirty = true; });
const endScrub = () => { if (!scrubbing) return; scrubbing = false; if (wasPlaying && player.position < player.duration - 0.1) player.play(); };
el.scrub.addEventListener('pointerup', endScrub); el.scrub.addEventListener('pointercancel', endScrub);
el.again.addEventListener('click', () => { setState('ready'); player.seek(0); view = 0; player.play(); });
el.another.addEventListener('click', () => { reset(); setState('idle'); });
el.retry.addEventListener('click', () => { reset(); setState('idle'); });
el.colors.addEventListener('click', () => {
  const stereo = roll.colorMode !== 'stereo';
  roll.setColorMode(stereo ? 'stereo' : 'pitch');
  el.colors.textContent = stereo ? 'Colour by stereo' : 'Colour by pitch'; dirty = true;
});
el.percussion.addEventListener('click', () => {
  const on = !roll.showPercussion;
  roll.setPercussion(on); el.percussion.classList.toggle('on', on); el.percussion.setAttribute('aria-pressed', String(on)); dirty = true;
});
el.stop.addEventListener('click', () => { if (!player) return; if (document.body.dataset.state === 'ended') setState('ready'); player.pause(); player.seek(0); view = 0; dirty = true; });
el.volume.addEventListener('input', () => {
  const v = Number(el.volume.value); slide(el.volume); player?.setVolume(v);
  el['vol-icon'].setAttribute('href', v > 0 ? '#i-volume' : '#i-mute');
});
slide(el.volume);

// Drag on the roll to scrub (pull down to play forward, as in the app); wheel to zoom; double-click to reset zoom.
let dragging = false, dragY = 0, resume = false;
el.roll.addEventListener('pointerdown', e => {
  if (!roll || e.offsetY > roll.hitY) return;
  dragging = true; dragY = e.clientY; resume = player.playing; player.pause();
  el.roll.setPointerCapture(e.pointerId);
});
el.roll.addEventListener('pointermove', e => {
  if (!dragging) return;
  player.seek(player.position + (e.clientY - dragY) / roll.pps); dragY = e.clientY; dirty = true;
});
const endDrag = () => { if (!dragging) return; dragging = false; if (resume && player.position < player.duration - 0.1) player.play(); };
el.roll.addEventListener('pointerup', endDrag); el.roll.addEventListener('pointercancel', endDrag);
el.roll.addEventListener('wheel', e => { e.preventDefault(); roll.setFall(roll.fall * 0.88 ** (-e.deltaY / (e.deltaMode ? 3 : 40))); setHint(); dirty = true; }, { passive: false });
el.roll.addEventListener('dblclick', () => { roll.setFall(1.2); setHint(); dirty = true; });
window.addEventListener('keydown', e => {
  if (!player || e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
  if (e.code === 'Space') { e.preventDefault(); el.play.click(); }
  else if (e.code === 'ArrowLeft') player.seek(player.position - 5);
  else if (e.code === 'ArrowRight') player.seek(player.position + 5);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) player?.pause(); });

// ---- file input -----------------------------------------------------------------------------------------------
el.file.addEventListener('change', () => { const f = el.file.files[0]; el.file.value = ''; if (f) handleFile(f); });
for (const type of ['dragenter', 'dragover']) window.addEventListener(type, e => { e.preventDefault(); if (document.body.dataset.state === 'idle') document.body.classList.add('dragging'); });
for (const type of ['dragleave', 'drop']) window.addEventListener(type, e => { e.preventDefault(); document.body.classList.remove('dragging'); });
window.addEventListener('drop', e => { const f = e.dataTransfer?.files?.[0]; if (f && document.body.dataset.state === 'idle') handleFile(f); });

// Test hook: lets the browser tests load a file without a picker.
window.__audioroll = { handleFile };

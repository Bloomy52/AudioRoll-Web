import { RELEASES_URL, REPO_URL, APP_URL } from './config.js';
import { setup } from './setup.js';
import { CORE_VERSION, CORE_COMMIT } from '../wasm/build.js';
import { decode, DecodeError, trackLabel, channelPairs } from './decode.js';
import { analyze } from './analyze.js';
import { Player } from './player.js';
import { fromFile, fromFolder, fromDrop } from './library.js';
import { peaksOf, playbackGainDb, antiClipGain, playbackLevel } from './levels.js';
import { setTip } from './tooltip.js';

const $ = id => document.getElementById(id);
const el = new Proxy({}, { get: (cache, id) => (cache[id] ??= $(id)) });
// Shortcut labels as on a Mac; phones and tablets have no keyboard to press them on.
const mac = /Mac/.test(navigator.platform || navigator.userAgent) && !matchMedia('(pointer: coarse)').matches;
const DEFAULT_FALL = 1.0; // FallingView's starting fall.

// Theme.clock and Theme.hz from the app: m:ss.d and "44.1 kHz".
const clock = s => { const t = Math.max(0, s), m = Math.floor(t / 60), r = t - m * 60; return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`; };
const hz = rate => (rate >= 1000 ? `${(rate / 1000).toFixed(rate % 1000 ? 2 : 0)} kHz` : `${rate} Hz`);
const slide = input => input.style.setProperty('--p', `${(100 * (input.value - input.min)) / ((input.max - input.min) || 1)}%`);

// ---- static text -----------------------------------------------------------------------------------------------
document.querySelectorAll('.min-seconds').forEach(n => (n.textContent = setup.minSeconds));
el.file.accept = setup.accept;
// The core the demo was built from, linked to its exact commit: it tracks AudioRoll's main, which may be past a release.
el['core-version'].textContent = `v${CORE_VERSION} at ${CORE_COMMIT.slice(0, 7)}`;
el['core-version'].href = `${APP_URL}/tree/${CORE_COMMIT}`;
for (const id of ['get-app', 'end-get', 'empty-get', 'releases']) el[id].href = RELEASES_URL;
// The app's status line counts its notices and lists them a line each; the page has one, its own limits.
el.notices.hidden = !setup.notices.length;
setTip(el.notices, setup.notices.join('\n'));
el['demo-source'].href = REPO_URL;
// The credits and licenses, reachable at any time. A click outside the card lands on the dialog itself; Esc is built in.
el['about-open'].addEventListener('click', () => el.about.showModal());
el['about-close'].addEventListener('click', () => el.about.close());
el.about.addEventListener('click', e => { if (e.target === el.about) el.about.close(); });
el['open-file'].textContent = mac ? 'Open file ⌘O' : 'Open file';
setTip(el['open-file'], mac ? '' : 'Ctrl+O');
el['open-folder'].textContent = mac ? 'Open folder ⇧⌘O' : 'Open folder';
setTip(el['open-folder'], `Scan a folder for audio and MIDI files.${mac ? '' : ' Ctrl+Shift+O'}`);
if (!('webkitdirectory' in el.folder)) el['open-folder'].disabled = true;

// ---- PillComboBox ----------------------------------------------------------------------------------------------
class Combo {
  constructor(host, { items, index = 0, label, title, onPick }) {
    this.host = host; this.onPick = onPick; this.index = index; this.open = false;
    host.innerHTML = '';
    this.button = Object.assign(document.createElement('button'), { type: 'button' });
    setTip(this.button, title);
    this.button.setAttribute('aria-haspopup', 'listbox');
    this.button.setAttribute('aria-label', label);
    const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chev.setAttribute('class', 'chev'); chev.setAttribute('aria-hidden', 'true');
    chev.innerHTML = '<use href="#i-chevron-down"/>';
    this.popup = Object.assign(document.createElement('div'), { className: 'popup', hidden: true });
    this.popup.setAttribute('role', 'listbox');
    host.append(this.button, chev, this.popup);
    this.setItems(items);
    this.button.addEventListener('click', () => this.toggle(!this.open));
    this.button.addEventListener('keydown', e => {
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        if (!this.open) return this.toggle(true);
        this.#move(e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'Escape' && this.open) { e.preventDefault(); this.toggle(false); }
      else if ((e.key === 'Enter' || e.key === ' ') && this.open) { e.preventDefault(); this.#pick(this.hi); }
    });
    document.addEventListener('pointerdown', e => { if (this.open && !host.contains(e.target)) this.toggle(false); });
  }
  setItems(items) {
    this.items = items.map(it => (typeof it === 'string' ? { label: it } : it));
    this.popup.innerHTML = '';
    this.options = this.items.map((it, i) => {
      // aria-disabled rather than disabled, so a locked option still gets the pointer and can show its tip.
      const o = Object.assign(document.createElement('button'), { type: 'button', className: 'option' });
      o.setAttribute('role', 'option');
      if (it.disabled) o.setAttribute('aria-disabled', 'true');
      setTip(o, it.title);
      o.append(it.label);
      if (it.tag) o.append(Object.assign(document.createElement('span'), { className: 'tag', textContent: it.tag }));
      o.addEventListener('click', () => this.#pick(i));
      o.addEventListener('pointerenter', () => this.#highlight(i));
      this.popup.append(o);
      return o;
    });
    this.set(Math.min(this.index, this.items.length - 1));
  }
  set(index) {
    this.index = index;
    this.button.textContent = this.items[index]?.label ?? '';
    this.options.forEach((o, i) => { o.classList.toggle('current', i === index); o.setAttribute('aria-selected', String(i === index)); });
  }
  toggle(open) {
    this.open = open; this.popup.hidden = !open; this.host.classList.toggle('open', open);
    this.button.setAttribute('aria-expanded', String(open));
    if (open) this.#highlight(this.index);
  }
  #highlight(i) { this.hi = i; this.options.forEach((o, j) => o.classList.toggle('highlighted', j === i)); }
  #move(step) {
    let i = this.hi;
    for (let n = 0; n < this.items.length; n++) { i = (i + step + this.items.length) % this.items.length; if (!this.items[i].disabled) break; }
    this.#highlight(i);
  }
  #pick(i) {
    if (this.items[i]?.disabled) return;
    this.toggle(false); this.button.focus();
    if (i !== this.index) { this.set(i); this.onPick?.(i); }
  }
}

// ---- state -----------------------------------------------------------------------------------------------------
let library = null, sceneFilter = -1, kindFilter = '', textFilter = '';
let current = null;            // { scene, id }
let drawn = null;              // The open entry's mode when it draws without an analysis (setup.js), else null.
let phase = 'idle';            // idle | loading | analysing | ready | ended | error | locked (a file only the app plays)
let player = null, roll = null, job = null, token = 0, raf = 0;
let view = 0, lastFrame = 0, dirty = true, truncated = false, clipSeconds = setup.minSeconds;
let peaks = null, autoGainDb = 0, clipGain = 1, autoVolume = true, repeat = false, showWaveform = false;
let facts = { channels: 2, rate: 0 };
// The open file's audio tracks and the track and channel pair being heard, as the app keeps them per sound.
const FIRST = { track: 0, pair: 0 };
let tracks = [], heard = FIRST;
let exportChosen = false;

const entryOf = sel => library?.scenes[sel.scene]?.entries[sel.id];
const manyScenes = () => (library?.scenes.length ?? 0) > 1;

function setStatus(text, error = false) {
  el.status.textContent = text;
  el['status-dot'].hidden = !text;
  el['status-line'].classList.toggle('error', error);
}

// ---- sidebar ---------------------------------------------------------------------------------------------------
const sceneCombo = new Combo(el['scene-combo'], { items: ['All folders'], label: 'Folder', onPick: i => { sceneFilter = i - 1; renderList(); } });

function renderLibrary() {
  const loaded = !!library;
  for (const id of ['lib-head', 'search', 'kinds']) el[id].hidden = !loaded;
  el['lib-empty'].hidden = loaded;
  el['tab-export'].disabled = !loaded;
  if (!loaded) return renderList();
  const all = library.scenes.flatMap(s => s.entries);
  const audio = all.filter(e => e.kind === 'audio').length, midi = all.length - audio;
  el['lib-name'].textContent = library.name;
  el['lib-count'].textContent = `${all.length} ${all.length === 1 ? 'item' : 'items'}`;
  el['lib-info'].hidden = !library.folder;
  el['lib-info'].textContent = library.scenes.length === 1 ? '1 folder' : `${library.scenes.length} folders`;
  el['scene-combo'].hidden = !manyScenes();
  sceneCombo.setItems(['All folders', ...library.scenes.map(s => s.name)]);
  sceneCombo.set(sceneFilter + 1);
  const counts = { '': all.length, audio, midi };
  for (const b of el.kinds.children) b.textContent = `${{ '': 'All', audio: 'Audio', midi: 'MIDI' }[b.dataset.kind]} ${counts[b.dataset.kind]}`;
  renderList();
}

function renderList() {
  const list = el.list;
  list.innerHTML = '';
  for (const b of el.kinds.children) { const on = b.dataset.kind === kindFilter; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }
  if (!library) { list.hidden = true; el.nothing.hidden = true; return; }
  const needle = textFilter.trim().toLowerCase();
  let shown = 0;
  library.scenes.forEach((scene, s) => {
    if (sceneFilter >= 0 && s !== sceneFilter) return;
    for (const entry of scene.entries) {
      if (kindFilter && entry.kind !== kindFilter) continue;
      if (needle && !entry.name.toLowerCase().includes(needle) && !entry.set.toLowerCase().includes(needle)) continue;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `item ${entry.kind}`;
      row.setAttribute('role', 'option');
      const selected = current && current.scene === s && current.id === entry.id;
      row.classList.toggle('selected', !!selected);
      row.setAttribute('aria-selected', String(!!selected));
      const what = entry.set || (entry.kind === 'midi' ? 'MIDI' : 'Audio');
      row.innerHTML = '<i class="mark"></i><span class="text"><span class="name"></span><span class="what"></span></span><span class="num"></span>';
      row.querySelector('.name').textContent = entry.name;
      row.querySelector('.what').textContent = manyScenes() && sceneFilter < 0 ? `${scene.name} · ${what}` : what;
      row.querySelector('.num').textContent = `#${entry.id + 1}`;
      row.addEventListener('click', () => selectEntry(s, entry.id));
      list.append(row);
      shown++;
    }
  });
  list.hidden = !shown;
  el.nothing.hidden = !!shown;
}

function showTab(exportTab) {
  exportChosen = exportTab;
  const showExport = exportChosen && !!library;
  el.library.hidden = showExport; el.export.hidden = !showExport;
  el['tab-library'].classList.toggle('on', !showExport); el['tab-library'].setAttribute('aria-selected', String(!showExport));
  el['tab-export'].classList.toggle('on', showExport); el['tab-export'].setAttribute('aria-selected', String(showExport));
}
el['tab-library'].addEventListener('click', () => showTab(false));
el['tab-export'].addEventListener('click', () => showTab(true));
el.search.addEventListener('input', () => { textFilter = el.search.value; renderList(); });
el.search.addEventListener('keydown', e => { if (e.key === 'Escape' || e.key === 'Enter') el.search.blur(); });
for (const b of el.kinds.children) b.addEventListener('click', () => { kindFilter = b.dataset.kind; renderList(); });

function openLibrary(lib, label) {
  if (!lib || lib.empty) { setStatus(`Could not open ${label}: no supported audio or MIDI files were found in this folder`, true); return; }
  el.about.close();
  reset();
  library = lib; sceneFilter = -1; kindFilter = ''; textFilter = ''; el.search.value = ''; current = null;
  try { setup.onEntry?.(null); } catch (e) { console.error(e); }
  const all = lib.scenes.flatMap(s => s.entries), audio = all.filter(e => e.kind === 'audio').length;
  let summary = `Opened ${lib.name}: ${audio} audio, ${all.length - audio} MIDI`;
  if (lib.folder) summary += ` in ${lib.scenes.length === 1 ? '1 folder' : `${lib.scenes.length} folders`}`;
  setStatus(summary);
  renderLibrary();
  setPhase('idle');
  // A single file plays at once; a folder waits for a pick, as in the app.
  if (!lib.folder) selectEntry(0, 0);
}

// ---- main column -----------------------------------------------------------------------------------------------
// The modes an audio entry offers (before one is open, those offered to every entry), and the one it opens in: the
// one picked for it, else one it prefers, else setup.mode, else the first it offers.
const modesFor = entry => setup.modes.filter(m => !m.available || (!!entry && m.available(entry)));
let offered = modesFor(null);
function modeFor(entry) {
  const usable = modesFor(entry).filter(m => !m.locked);
  return usable.find(m => m.id === entry.picked) || usable.find(m => m.preferred?.(entry))
    || usable.find(m => m.id === setup.mode) || usable[0];
}
const modeItems = modes => modes.map(({ label, locked, tag, title }) => ({ label, disabled: !!locked, tag, title }));
const analysisCombo = new Combo(el['analysis-combo'], {
  label: 'Audio note analysis', index: Math.max(0, offered.findIndex(m => m.id === setup.mode)),
  title: setup.modeTitle,
  items: modeItems(offered),
  // A new mode analyses the open sound again, keeping its track and channel pair.
  onPick: i => {
    const mode = offered[i], entry = current && entryOf(current);
    if (mode.entry) setup.mode = mode.id;
    if (entry?.kind !== 'audio') return;
    entry.picked = mode.id;
    selectEntry(current.scene, current.id, { pick: heard });
  },
});
// Lists the modes `entry` offers in the picker, showing the one it opens in, and returns that one (undefined when it
// offers none that can be picked).
function showModes(entry) {
  const mode = modeFor(entry);
  offered = modesFor(entry);
  analysisCombo.setItems(modeItems(offered));
  analysisCombo.set(Math.max(0, offered.indexOf(mode)));
  return mode;
}

// Opens the open entry again, keeping its track and channel pair: for when something it opens with has changed.
export function reopen() {
  if (current) selectEntry(current.scene, current.id, { pick: heard });
}
const colourCombo = new Combo(el['colour-combo'], {
  label: 'Colour by', items: ['Colour by pitch', 'Colour by stereo'],
  onPick: i => { if (roll) { roll.setColorMode(i ? 'stereo' : 'pitch'); dirty = true; } },
});

// ---- Audio track and Listen to channels (StreamStage.qml) -----------------------------------------------------
const trackCombo = new Combo(el['track-combo'], {
  label: 'Audio track', items: [],
  onPick: i => switchTo({ track: i, pair: 0 }, trackLabel(i, tracks[i])),
});
const pairCombo = new Combo(el['pair-combo'], {
  label: 'Playback channels', items: [],
  onPick: i => switchTo({ track: heard.track, pair: i }, `channels ${channelPairs(facts.channels)[i]}`),
});
function renderPickers() {
  const labels = tracks.map((t, i) => trackLabel(i, t)), pairs = channelPairs(facts.channels);
  el['track-pick'].hidden = labels.length <= 1;
  el['pair-pick'].hidden = pairs.length <= 1;
  trackCombo.setItems(labels); trackCombo.set(heard.track);
  pairCombo.setItems(pairs); pairCombo.set(heard.pair);
}
// As Studio::selectAudioTrack and selectChannelPair: load the sound again with the new choice and say what is heard.
// A choice that cannot be decoded goes back to the one before it, with the reason in the status line.
function switchTo(pick, what) {
  if (!current) return;
  selectEntry(current.scene, current.id, { pick, back: heard, ok: `Listening to ${what}`, failed: `Could not switch to ${what}` });
}

function describe() {
  const entry = current && entryOf(current);
  if (!entry) return '';
  const parts = [entry.kind === 'midi' ? 'MIDI' : 'Audio'];
  if (entry.set) parts.push(entry.set);
  if (player) {
    parts.push(hz(facts.rate), `${facts.channels} ${facts.channels === 1 ? 'channel' : 'channels'}`, clock(player.duration));
    if (player.loop) parts.push(`loops ${clock(player.loop.start)} to ${clock(player.loop.end)}`);
    if (truncated) parts.push(`first ${Math.round(clipSeconds)} s of the file`);
  }
  // Sidecars the app would use; the demo says they were found rather than dropping them silently.
  if (entry.kind === 'audio') parts.push(...setup.entryNotes(entry));
  return parts.join(', ');
}

function setHint() {
  el.hint.textContent = `${Math.round((roll?.fall ?? DEFAULT_FALL) * 1000)} ms ahead · ${matchMedia('(pointer: coarse)').matches ? '' : 'scroll to zoom · '}drag to scrub`;
}

function setPhase(next, message = '') {
  phase = next;
  document.body.dataset.state = next;
  const stream = next === 'analysing' || next === 'ready' || next === 'ended';
  const entry = current && entryOf(current);
  el.title.textContent = entry ? entry.name : (library ? 'Choose a file' : 'Welcome');
  // Main.qml's window title, with the demo named in it.
  document.title = `${entry ? `${entry.name} — ` : library ? `${library.name} — ` : ''}${setup.appName}`;
  el.facts.textContent = describe();
  el.facts.hidden = !el.facts.textContent;

  el.toolbar.hidden = !stream; el.hint.hidden = !stream;
  // A MIDI file is drawn from its notes, so the controls for listening to audio do not apply (as in the app).
  const midi = entry?.kind === 'midi';
  for (const id of ['analysis-combo', 'percussion', 'colour-combo']) el[id].hidden = midi;
  // A mode that draws without an analysis has no percussion or stereo to show.
  for (const id of ['percussion', 'colour-combo']) if (drawn) el[id].hidden = true;
  el.player.hidden = !stream;
  el.analysing.hidden = next !== 'analysing';
  el.endcard.hidden = next !== 'ended';
  el.busy.hidden = next !== 'loading';
  el.empty.hidden = stream || next === 'loading';
  el.empty.classList.toggle('error', next === 'error');
  el['empty-use'].setAttribute('href', next === 'error' ? '#i-warning' : '#i-notes');
  el['empty-note'].hidden = next === 'error' || next === 'locked';
  el['empty-get'].hidden = next !== 'locked';
  el['empty-text'].textContent = next === 'error' || next === 'locked' ? message
    : library ? 'Pick an audio or MIDI file from the library.'
    : `Drop an audio, video, or MIDI file, or folder here, or press ${mac ? '⌘O.' : 'Ctrl+O.'}`;
  el.waveform.hidden = !(stream && showWaveform);

  const canPlay = !!player && stream;
  document.body.classList.toggle('can-play', canPlay);
  for (const id of ['play', 'stop', 'scrub']) el[id].disabled = !canPlay;
  if (!player) {
    el['time-now'].textContent = clock(0); el['time-total'].textContent = `of ${clock(0)}`;
    el.scrub.value = '0'; slide(el.scrub);
  }
  syncAutoVolume();
  setHint();
  if (stream) layout();
}

// ---- loading ---------------------------------------------------------------------------------------------------
// Tells setup.onAnalysis, if set, how the running analysis is going (see setup.js).
function report(event) {
  try { setup.onAnalysis?.(event); } catch (e) { console.error(e); }
}

function reset() {
  token++;
  if (job) { job.cancel(); job = null; report({ phase: 'stopped' }); }
  cancelAnimationFrame(raf); raf = 0;
  player?.destroy(); player = null; roll?.destroy?.(); roll = null; peaks = null; autoGainDb = 0; clipGain = 1; drawn = null;
  el['track-pick'].hidden = true; el['pair-pick'].hidden = true;
}

function fail(entry, message, statusText) {
  reset();
  setStatus(statusText || `Could not load ${entry.name}: ${message}`, true);
  setPhase('error', statusText || message);
}

// The app always opens a file on its first audio track; its FFmpeg decodes them all. The demo's cannot, so a file opened
// on a track it cannot decode goes on to the next one, listing every track in the picker and saying which were skipped.
async function selectEntry(scene, id, { pick = FIRST, back = null, ok = '', failed = '', error = false, skipped = [] } = {}) {
  reset();
  const mine = token;
  current = { scene, id };
  renderList();
  const entry = entryOf(current);
  try { setup.onEntry?.(entry); } catch (e) { console.error(e); }
  if (entry.kind === 'midi' && setup.openMidi) return openMidi(entry, mine);
  if (entry.kind === 'midi') {
    // A demo limit, not a failure: shown in the app's own empty state with marigold, never coral.
    setStatus(`${entry.name} is a MIDI file. MIDI plays in the desktop app.`);
    setPhase('locked', 'MIDI files play in the desktop app as a falling piano roll. The web demo listens to audio and video files.');
    return;
  }
  const mode = showModes(entry);
  if (!mode) {
    // Every mode the page has is locked or not offered for this file: say so, as for a file only the app plays.
    setStatus(`${entry.name} has no analysis to open in here.`);
    setPhase('locked', 'None of the analyses on this page can open this file.');
    return;
  }
  if (mode.draw) drawn = mode;
  el['busy-text'].textContent = `Loading ${entry.name}…`;
  setPhase('loading');
  try {
    const { pcm, rate, channels, tracks: found, loop } = await decode(entry.file, setup.maxSeconds, pick);
    if (mine !== token) return;
    const decoded = pcm.length / 2 / rate;
    if (decoded < 1) throw new DecodeError('That clip is too short to show. Try a longer one.');
    facts = { rate, channels };
    tracks = found; heard = pick;
    if (skipped.length) {
      const what = skipped.length === 1 ? `${skipped[0]} can't` : `${skipped.join(' and ')} can't`;
      ok = `${what} be decoded in the web demo, so this is ${trackLabel(pick.track, found[pick.track])}.`;
    }
    renderPickers();
    if (mode.draw) return await drawWith(mode, entry, mine, { pcm, rate, loop, decoded, ok, error });
    const input = await setup.analysisInput?.(entry, mode) ?? null;
    if (mine !== token) return;
    el['analysing-text'].textContent = 'Finding notes…';
    el['analysing-note'].textContent = '';
    job = analyze(pcm, rate, (seconds, clip) => {
      if (mine !== token) return;
      // The clip length is known once the device is timed: playback starts being available then, as in the app,
      // where the sound plays while its analysis runs.
      startPlayer(pcm, rate, clip, decoded, ok, error, loop);
      el['analysing-note'].textContent = seconds >= 3 ? `About ${Math.round(seconds)} seconds on this device` : '';
      report({ phase: 'estimate', seconds, clipSeconds: clip });
    }, mode, input, loop);
    report({ phase: 'start', name: entry.name, mode: mode.id, seconds: decoded, cancel: () => stopAnalysis(mine, entry) });
    const result = await job.promise;
    if (mine !== token) return;
    job = null;
    report({ phase: 'done', seconds: result.measured / 1000, clipSeconds: result.clipSeconds });
    if (!player) startPlayer(pcm, rate, result.clipSeconds, decoded, ok, error, loop);
    console.info(`[audioroll] ${rate} Hz, analysis ${result.measured.toFixed(0)} ms for ${result.clipSeconds.toFixed(1)} s, wasm heap ${result.heapMB} MB`);
    roll = setup.createRoll(el.roll, result.grid, mode.id);
    roll.setFall(DEFAULT_FALL);
    roll.setColorMode(colourCombo.index ? 'stereo' : 'pitch');
    roll.setPercussion(el.percussion.classList.contains('on'));
    showLoop();
    dirty = true;
    setPhase(phase === 'ended' ? 'ended' : 'ready');
  } catch (e) {
    if (mine !== token) return;
    console.error(e);
    const message = e instanceof DecodeError ? e.message : `That didn't work: ${e.message}`;
    if (job) { job = null; report({ phase: 'failed', message }); }
    if (back) { selectEntry(scene, id, { pick: back, ok: `${failed}: ${message}`, error: true }); return; }
    const found = e.tracks || [];
    if (pick.track + 1 < found.length) {
      selectEntry(scene, id, { pick: { track: pick.track + 1, pair: 0 }, skipped: [...skipped, trackLabel(pick.track, found[pick.track])] });
      return;
    }
    fail(entry, message);
  }
}

// An audio entry in a mode that draws without an analysis (setup.js): it plays the decoded sound while the mode makes
// the roll. A failure is thrown on, to selectEntry.
async function drawWith(mode, entry, mine, { pcm, rate, loop, decoded, ok, error }) {
  startPlayer(pcm, rate, Math.min(decoded, setup.maxSeconds), decoded, ok, error, loop);
  el['analysing-text'].textContent = 'Drawing the notes…';
  el['analysing-note'].textContent = '';
  const made = await mode.draw(entry, { pcm, rate, loop: player.loop });
  if (mine !== token) { made?.destroy?.(); return; }
  roll = made.createRoll(el.roll);
  roll.setFall(DEFAULT_FALL);
  showLoop();
  dirty = true;
  setPhase(phase === 'ended' ? 'ended' : 'ready');
}

// A MIDI file through setup.openMidi: it plays the sound that returns and draws with the roll it makes.
async function openMidi(entry, mine) {
  el['busy-text'].textContent = `Loading ${entry.name}…`;
  setPhase('loading');
  try {
    const sound = await setup.openMidi(entry.file);
    if (mine !== token) { sound.destroy?.(); return; }
    facts = { rate: sound.rate, channels: 2 };
    tracks = []; heard = FIRST;
    renderPickers();
    // The page's length limit applies as for audio: past it the sound fades out to the end card.
    const seconds = sound.pcm.length / 2 / sound.rate;
    startPlayer(sound.pcm, sound.rate, Math.min(seconds, setup.maxSeconds), seconds);
    roll = sound.createRoll(el.roll);
    showLoop();
    roll.setFall(DEFAULT_FALL);
    dirty = true;
    setPhase('ready');
  } catch (e) {
    if (mine !== token) return;
    console.error(e);
    fail(entry, e?.message || String(e));
  }
}

// Stops the analysis that `mine` started and goes back to choosing a file.
function stopAnalysis(mine, entry) {
  if (mine !== token || !job) return;
  reset();
  current = null;
  try { setup.onEntry?.(null); } catch (e) { console.error(e); }
  renderList();
  setStatus(`Stopped finding notes in ${entry.name}`);
  setPhase('idle');
}

// `loop` is the sound's loop in frames, or null; one that runs past the clip is left out, as the clip cannot play it.
// Where the page caps how much is played, the cap also bounds one listen, however many times a loop goes round.
function startPlayer(pcm, rate, clip, decoded, status = '', error = false, loop = null) {
  clipSeconds = clip;
  truncated = clipSeconds >= setup.maxSeconds - 0.05 || decoded > clipSeconds + 0.05;
  const trimmed = pcm.slice(0, Math.floor(clipSeconds * rate) * 2);
  peaks = peaksOf(trimmed);
  autoGainDb = playbackGainDb(trimmed, rate);
  clipGain = antiClipGain(trimmed);
  const limit = Number.isFinite(setup.maxSeconds) ? Math.max(clipSeconds, setup.minSeconds) : Infinity;
  player = new Player(trimmed, rate, { fadeOut: truncated, loop, limit });
  player.repeat = repeat;
  player.setVolume(Number(el.volume.value));
  applyLevel();
  player.addEventListener('state', syncTransport);
  player.addEventListener('ended', () => { if ((!repeat || player.limited) && setup.endCard) { setPhase('ended', ''); showEnd(); } });
  el.scrub.max = String(player.duration); el.scrub.value = '0'; slide(el.scrub);
  el['time-total'].textContent = `of ${clock(player.duration)}`;
  view = 0; lastFrame = 0; dirty = true;
  setStatus(status || `${entryOf(current).name} ready — ${rate} Hz, ${player.duration.toFixed(1)} s`, error);
  setPhase('analysing');
  syncTransport();
  raf = requestAnimationFrame(frame);
}

function showEnd() {
  // A listen that reached the page's cap ends as a cut-short clip does, however many times it went round.
  const capped = truncated || !!player?.limited;
  const cap = Math.round(player?.limited ? player.limit : clipSeconds);
  el['end-title'].textContent = capped ? `That's ${cap} seconds. Get the full app.` : 'That’s the whole clip. Get the full app.';
  el['end-note'].textContent = capped
    ? 'The app analyzes the whole file, with Fast analysis, Acoustic events, MIDI, video export and more.'
    : 'The app adds Fast analysis, Acoustic events, MIDI, and video and WAV export.';
}

// The sound's loop, and what Repeat plays again (the loop, or the whole sound), or null when it is off: for a roll
// that draws them (setLoop and setRepeat, both optional; times in seconds).
function showLoop() {
  roll?.setLoop?.(player?.loop ?? null);
  roll?.setRepeat?.(repeat && player ? { start: player.repeatStart, end: player.repeatEnd } : null);
}

// ---- auto volume (TransportBar's Auto volume toggle) -----------------------------------------------------------
function applyLevel() { player?.setLevel(playbackLevel(autoVolume ? 10 ** (autoGainDb / 20) : 1, clipGain)); }
function syncAutoVolume() {
  const b = el['auto-volume'];
  const signed = `${autoGainDb < 0 ? '−' : '+'}${Math.abs(autoGainDb).toFixed(1)} dB`;
  b.hidden = !player || Math.abs(autoGainDb) < 0.05;
  b.textContent = compact ? signed : `Auto volume ${signed}`;
  setTip(b, `Auto volume adjusts playback by ${signed}.`);
  b.classList.toggle('on', autoVolume); b.setAttribute('aria-pressed', String(autoVolume));
}
el['auto-volume'].addEventListener('click', () => { autoVolume = !autoVolume; applyLevel(); syncAutoVolume(); });

// ---- frame loop ------------------------------------------------------------------------------------------------
function frame(now) {
  raf = requestAnimationFrame(frame);
  if (!player) return;
  const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0;
  lastFrame = now;
  player.tick();
  const target = player.heard;
  const before = view;
  if (dragging) view = target;
  else if (player.playing) {
    // Step by the frame time and lean on the audio clock, so frames move evenly instead of jittering with it. While
    // a repeat goes round, both are read round the loop (SpectrumRoll::pacePlayback), so the wrap is not a jump.
    const paced = view + dt, start = player.repeatStart, end = player.repeatEnd, period = end - start;
    const round = player.repeat && period > 0 && view >= start && view < end && target >= start && target < end;
    const err = round ? (target - paced) - period * Math.round((target - paced) / period) : target - paced;
    const next = paced + err * (1 - Math.exp(-dt / 0.3));
    view = Math.abs(err) > 0.1 ? target : round ? start + ((((next - start) % period) + period) % period) : next;
  } else view = Math.abs(target - view) < 1e-4 ? target : view + (target - view) * (1 - Math.exp(-dt * 18));
  if (view !== before || dirty) {
    roll?.render(view);
    if (showWaveform) drawWaveform();
    dirty = false;
    if (!scrubbing) { el.scrub.value = String(player.position); slide(el.scrub); }
    el['time-now'].textContent = clock(player.position);
  }
}

// ---- Waveform.qml ----------------------------------------------------------------------------------------------
function drawWaveform() {
  const c = el.waveform, r = c.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
  if (!peaks || r.width < 20) return;
  if (c.width !== Math.round(r.width * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
  const x = c.getContext('2d'), w = r.width - 12, h = r.height - 12, n = peaks.length, step = w / n, mid = 6 + h / 2;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, r.width, r.height);
  const progress = player && player.duration > 0 ? Math.min(1, player.position / player.duration) : 0;
  const bar = Math.max(1, step - 1);
  // Waveform.qml's loop: a tinted span with a bar at each end, under the waveform.
  const loop = player?.loop;
  if (loop && player.duration > 0) {
    const x0 = 6 + w * loop.start / player.duration, x1 = 6 + w * loop.end / player.duration;
    x.fillStyle = 'rgba(255,138,117,0.12)'; x.fillRect(x0, 6, x1 - x0, h);
    x.fillStyle = '#ff8a75'; x.fillRect(x0, 6, 3, h); x.fillRect(x1 - 3, 6, 3, h);
  }
  for (const lit of [false, true]) {
    x.save();
    x.beginPath(); x.rect(6, 6, lit ? w * progress : w, h); x.clip();
    x.fillStyle = lit ? '#ffd15c' : '#4a5fc4';
    for (let i = 0; i < n; i++) { const bh = Math.max(1.5, peaks[i] ** 0.8 * (h - 6)); x.fillRect(6 + i * step, mid - bh / 2, bar, bh); }
    x.restore();
  }
  if (player) { x.fillStyle = '#6fe3d4'; x.fillRect(6 + w * progress - 1, 6, 2, h); }
}
let waveScrub = false, waveResume = false;
const waveSeek = e => { const r = el.waveform.getBoundingClientRect(); player.seek(Math.max(0, Math.min(1, (e.clientX - r.left - 6) / (r.width - 12))) * player.duration); view = player.position; dirty = true; };
el.waveform.addEventListener('pointerdown', e => {
  if (!player) return;
  if (phase === 'ended') setPhase('ready');
  waveScrub = true; waveResume = player.playing; player.pause(); el.waveform.setPointerCapture(e.pointerId); waveSeek(e);
});
el.waveform.addEventListener('pointermove', e => { if (waveScrub) waveSeek(e); });
const endWave = () => { if (!waveScrub) return; waveScrub = false; if (waveResume) player.play(); };
el.waveform.addEventListener('pointerup', endWave); el.waveform.addEventListener('pointercancel', endWave);

// ---- sizing ----------------------------------------------------------------------------------------------------
let compact = false;
function layout() {
  const wasCompact = compact;
  compact = el.transport.getBoundingClientRect().width < 820;
  el.transport.classList.toggle('compact', compact);
  if (compact !== wasCompact) syncAutoVolume();
  if (!roll || el.player.hidden) return;
  const r = el.player.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) return;
  roll.resize(Math.round(r.width - 2), Math.round(r.height - 2), Math.min(window.devicePixelRatio || 1, 2));
  dirty = true;
}
new ResizeObserver(layout).observe(el.player);
new ResizeObserver(layout).observe(el.transport);
new ResizeObserver(() => { dirty = true; }).observe(el.waveform);

// ---- transport -------------------------------------------------------------------------------------------------
function syncTransport() {
  const playing = !!player?.playing;
  el['play-icon'].setAttribute('href', playing ? '#i-pause' : '#i-play');
  el.play.classList.toggle('playing', playing);
  el.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  dirty = true;
}
async function togglePlay() {
  if (!player) return;
  if (phase === 'ended') { setPhase(roll ? 'ready' : 'analysing'); player.seek(0); view = 0; }
  try { player.playing ? player.pause() : await player.play(); } catch (e) { console.error(e); }
}
el.play.addEventListener('click', togglePlay);
el.stop.addEventListener('click', () => {
  if (!player) return;
  if (phase === 'ended') setPhase(roll ? 'ready' : 'analysing');
  player.pause(); player.seek(0); view = 0; dirty = true;
});
let scrubbing = false, wasPlaying = false;
el.scrub.addEventListener('pointerdown', () => { if (!player) return; scrubbing = true; wasPlaying = player.playing; player.pause(); if (phase === 'ended') setPhase(roll ? 'ready' : 'analysing'); });
el.scrub.addEventListener('input', () => { slide(el.scrub); player?.seek(Number(el.scrub.value)); view = player?.position ?? 0; dirty = true; });
const endScrub = () => { if (!scrubbing) return; scrubbing = false; if (wasPlaying && player.position < player.duration - 0.1) player.play(); };
el.scrub.addEventListener('pointerup', endScrub); el.scrub.addEventListener('pointercancel', endScrub);
el.again.addEventListener('click', () => { setPhase(roll ? 'ready' : 'analysing'); player.seek(0); view = 0; player.play(); });
el.loop.addEventListener('click', () => {
  repeat = !repeat;
  if (player) player.repeat = repeat;
  showLoop();
  dirty = true;
  el.loop.classList.toggle('on', repeat); el.loop.setAttribute('aria-pressed', String(repeat));
});
el.percussion.addEventListener('click', () => {
  const on = !el.percussion.classList.contains('on');
  el.percussion.classList.toggle('on', on); el.percussion.setAttribute('aria-pressed', String(on));
  roll?.setPercussion(on); dirty = true;
});
el['waveform-toggle'].addEventListener('click', () => {
  showWaveform = !showWaveform;
  el['waveform-toggle'].classList.toggle('on', showWaveform); el['waveform-toggle'].setAttribute('aria-pressed', String(showWaveform));
  setPhase(phase);
});
el.volume.addEventListener('input', () => {
  const v = Number(el.volume.value); slide(el.volume); player?.setVolume(v);
  el['vol-icon'].setAttribute('href', v > 0 ? '#i-volume' : '#i-mute');
});
slide(el.volume);

// Drag on the roll to scrub (pull down to play forward, as in the app); wheel to zoom; double-click to reset zoom.
let dragging = false, dragY = 0, resume = false;
el.roll.addEventListener('pointerdown', e => {
  if (!roll || !player || e.offsetY > roll.hitY) return;
  if (phase === 'ended') setPhase('ready');
  dragging = true; dragY = e.clientY; resume = player.playing; player.pause();
  el.roll.setPointerCapture(e.pointerId);
});
el.roll.addEventListener('pointermove', e => {
  if (!dragging) return;
  player.seek(player.position + (e.clientY - dragY) / roll.pps); dragY = e.clientY; dirty = true;
});
const endDrag = () => { if (!dragging) return; dragging = false; if (resume && player.position < player.duration - 0.1) player.play(); };
el.roll.addEventListener('pointerup', endDrag); el.roll.addEventListener('pointercancel', endDrag);
el.roll.addEventListener('wheel', e => { if (!roll) return; e.preventDefault(); roll.setFall(roll.fall * 0.88 ** (-e.deltaY / (e.deltaMode ? 3 : 40))); setHint(); dirty = true; }, { passive: false });
el.roll.addEventListener('dblclick', () => { if (!roll) return; roll.setFall(DEFAULT_FALL); setHint(); dirty = true; });

// Main.qml's shortcuts: Space plays, ⌘O / Ctrl+O opens a file, ⇧⌘O / Ctrl+Shift+O a folder. Arrows step 5 s.
window.addEventListener('keydown', e => {
  const mod = mac ? e.metaKey : e.ctrlKey;
  if (mod && e.code === 'KeyO') { e.preventDefault(); (e.shiftKey ? el.folder : el.file).click(); return; }
  const typing = e.target instanceof HTMLInputElement && e.target.type !== 'range';
  if (typing || el.about.open || !player || e.target.closest?.('.combo')) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.code === 'ArrowLeft' && e.target === document.body) player.seek(player.position - 5);
  else if (e.code === 'ArrowRight' && e.target === document.body) player.seek(player.position + 5);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) player?.pause(); });

// ---- opening ---------------------------------------------------------------------------------------------------
el['open-file'].addEventListener('click', () => el.file.click());
el['open-folder'].addEventListener('click', () => el.folder.click());
el.file.addEventListener('change', () => { const f = el.file.files[0]; el.file.value = ''; if (f) openLibrary(fromFile(f), f.name); });
el.folder.addEventListener('change', () => {
  const files = [...el.folder.files]; el.folder.value = '';
  if (!files.length) return;
  const items = files.map(file => ({ file, path: file.webkitRelativePath || file.name }));
  openLibrary(fromFolder(items) || { empty: true }, items[0].path.split('/')[0]);
});
for (const type of ['dragenter', 'dragover']) window.addEventListener(type, e => { e.preventDefault(); document.body.classList.add('dragging'); });
for (const type of ['dragleave', 'drop']) window.addEventListener(type, e => { e.preventDefault(); if (type === 'drop' || !e.relatedTarget) document.body.classList.remove('dragging'); });
window.addEventListener('drop', async e => {
  if (!e.dataTransfer) return;
  const name = e.dataTransfer.files?.[0]?.name || 'that';
  try { const lib = await fromDrop(e.dataTransfer); if (lib) openLibrary(lib, lib.name || name); }
  catch (err) { console.error(err); setStatus(`Could not open ${name}: ${err.message}`, true); }
});

// Test hook: lets the browser tests load a file without a picker.
window.__audioroll = { handleFile: f => openLibrary(fromFile(f), f.name) };

renderLibrary();
showTab(false);
setPhase('idle');

// The library, as the app builds it (gui/library.cpp): one file is a library of one; a folder is scanned for audio and
// MIDI files, grouped into a scene per folder, each sorted by file name, with paired MIDI sidecars left out. Video files are
// audio entries: only their sound is used. An audio entry keeps its MIDI sidecar and .roll hints, found as the app finds
// them (gui/jobs.cpp): `song.ext.mid` before `song.mid`, `song.ext.roll` before `song.roll`.
const AUDIO = new Set(['wav', 'mp3', 'flac', 'ogg', 'opus', 'm4a', 'aac', 'aiff', 'aif', 'wma', 'wv', 'mka', 'caf', 'ac3', 'dts',
  'mp4', 'm4v', 'mov', 'mkv', 'avi', 'ts', 'mts', 'm2ts', 'mpg', 'mpeg', 'wmv', 'flv', 'ogv', '3gp', '3g2']);
const MIDI = new Set(['mid', 'midi']);

const ext = name => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; };
const stem = name => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(0, i) : name; };
const dirOf = path => { const i = path.lastIndexOf('/'); return i >= 0 ? path.slice(0, i) : ''; };
const baseOf = path => path.slice(path.lastIndexOf('/') + 1);
export const isMidiName = name => MIDI.has(ext(name));
export const canOpen = name => AUDIO.has(ext(name)) || MIDI.has(ext(name));
const isHints = name => ext(name) === 'roll';

function entry(id, file, name) {
  return { id, file, kind: isMidiName(name) ? 'midi' : 'audio', name: stem(name) || name, set: ext(name).toUpperCase() };
}

export function fromFile(file) {
  return { name: file.name, folder: false, scenes: [{ name: 'Files', entries: [entry(0, file, file.name)] }] };
}

// `items` are { file, path } with paths relative to the folder's parent, e.g. "Album/Disc 1/track.flac".
export function fromFolder(items) {
  const rootName = items.length ? items[0].path.split('/')[0] : 'Folder';
  const visible = items.filter(({ path }) => !path.split('/').some(part => part.startsWith('.')));
  const key = path => `${dirOf(path)}/${stem(baseOf(path))}`;
  const audio = visible.filter(({ path }) => AUDIO.has(ext(path)));
  // A sidecar's key is its path without its own extension: `song.mp3.mid` and `song.mid` both name `song.mp3`.
  const byKey = test => new Map(visible.filter(({ path }) => test(path)).map(it => [key(it.path), it]));
  const midiByKey = byKey(path => MIDI.has(ext(path))), hintsByKey = byKey(isHints);
  const sidecarOf = (found, path) => found.get(`${dirOf(path)}/${baseOf(path)}`) || found.get(key(path));
  // A MIDI file beside an audio file of the same name belongs to that audio.
  const paired = new Set(audio.map(({ path }) => sidecarOf(midiByKey, path)).filter(Boolean));
  const midi = visible.filter(it => MIDI.has(ext(it.path)) && !paired.has(it));
  const byFolder = new Map();
  for (const item of [...audio, ...midi]) {
    const dir = dirOf(item.path);
    if (!byFolder.has(dir)) byFolder.set(dir, []);
    byFolder.get(dir).push(item);
  }
  if (!byFolder.size) return null;
  const scenes = [...byFolder.keys()].sort().map(dir => {
    const list = byFolder.get(dir).sort((a, b) => (baseOf(a.path) < baseOf(b.path) ? -1 : 1));
    const entries = list.map((it, i) => {
      const e = entry(i, it.file, baseOf(it.path));
      if (e.kind === 'audio') {
        const sidecar = sidecarOf(midiByKey, it.path), hints = sidecarOf(hintsByKey, it.path);
        e.sidecar = sidecar ? baseOf(sidecar.path) : ''; e.sidecarFile = sidecar?.file || null;
        e.hints = !!hints; e.hintsFile = hints?.file || null;
      }
      return e;
    });
    return { name: dir === rootName ? rootName : dir.slice(rootName.length + 1), entries };
  });
  return { name: rootName, folder: true, scenes };
}

// Files dropped on the page: walks dropped folders through the entries API.
export async function fromDrop(dataTransfer) {
  const roots = [...(dataTransfer.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  const folder = roots.find(r => r.isDirectory);
  if (!folder) { const f = dataTransfer.files?.[0]; return f ? fromFile(f) : null; }
  const items = [];
  const walk = async (dir, prefix) => {
    const reader = dir.createReader();
    for (;;) {
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) {
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory) await walk(e, `${prefix}/${e.name}`);
        else if (canOpen(e.name) || isHints(e.name)) items.push({ file: await new Promise((res, rej) => e.file(res, rej)), path: `${prefix}/${e.name}` });
      }
    }
  };
  await walk(folder, folder.name);
  return fromFolder(items) || { name: folder.name, folder: true, scenes: [], empty: true };
}

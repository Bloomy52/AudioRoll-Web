// Builds the native twin and writes tests/golden/<name>.grid from the generated fixtures.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fixtures, pcm } from './fixtures.mjs';
const root = new URL('..', import.meta.url).pathname;
execFileSync('cmake', ['-S', 'wasm', '-B', 'build/native', '-DCMAKE_BUILD_TYPE=Release'], { cwd: root, stdio: 'inherit' });
execFileSync('cmake', ['--build', 'build/native', '-j'], { cwd: root, stdio: 'inherit' });
mkdirSync(root + 'tests/tmp', { recursive: true });
mkdirSync(root + 'tests/golden', { recursive: true });
for (const name of Object.keys(fixtures)) {
  const raw = root + `tests/tmp/${name}.s16`;
  writeFileSync(raw, Buffer.from(pcm(name).buffer));
  execFileSync(root + 'build/native/native_cli', [raw, String(fixtures[name][0]), root + `tests/golden/${name}.grid`]);
  console.log('golden', name);
}

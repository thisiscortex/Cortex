import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const directory = path.join(root, 'electron', 'jarvis-live');
const files = readdirSync(directory)
  .filter((name) => name.endsWith('.js'))
  .sort()
  .map((name) => path.join(directory, name));

for (const file of files) {
  const checked = spawnSync(process.execPath, ['--check', file], { cwd: root, stdio: 'inherit' });
  if (checked.status !== 0) process.exit(checked.status ?? 1);
}

const tests = files.filter((file) => file.endsWith('.test.js'));
const tested = spawnSync(process.execPath, ['--test', ...tests], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(tested.status ?? 1);

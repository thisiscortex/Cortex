import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = process.argv[2];
if (!output || !path.isAbsolute(output)) throw new Error('Pass an absolute scratch output directory');
fs.mkdirSync(output, { recursive: true });
execFileSync('bun', ['build', 'scripts/voice-setup-fixture.tsx', 'scripts/voice-composer-fixture.tsx',
  '--target', 'browser', '--outdir', output, '--minify'], { cwd: root, stdio: 'inherit' });
for (const name of ['index.html', 'composer.html']) {
  fs.copyFileSync(path.join(root, 'scripts', 'fixtures', 'voice-setup', name), path.join(output, name));
}

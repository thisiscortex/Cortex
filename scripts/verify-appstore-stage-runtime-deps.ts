import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-app-stage-deps-'));
process.env.CORTEX_APPS_ROOT = path.join(temporary, 'apps');

const write = (root: string, relative: string, value: string) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
};

try {
  const packageDir = path.join(temporary, 'package');
  write(packageDir, 'cortex-app.json', '{}\n');
  write(packageDir, 'control/server.mjs', '// control\n');
  write(packageDir, 'node_modules/root-dev-only/package.json', '{}\n');
  write(packageDir, 'runtime/server.js', '// runtime\n');
  write(packageDir, 'runtime/node_modules/next/package.json', '{"name":"next"}\n');
  write(packageDir, 'runtime/node_modules/next/node_modules/nested/package.json', '{"name":"nested"}\n');
  write(packageDir, 'other/node_modules/not-declared/package.json', '{}\n');

  const { stageAppPackage } = await import('../lib/appstore/engine/stage');
  const { appPaths } = await import('../lib/appstore/paths');
  stageAppPackage('runtime-deps-probe', packageDir, [
    'control/server.mjs',
    'runtime/server.js',
    'runtime/node_modules/next/package.json',
  ]);
  const staged = appPaths('runtime-deps-probe').current;
  assert(fs.existsSync(path.join(staged, 'runtime/node_modules/next/package.json')));
  assert(fs.existsSync(path.join(staged, 'runtime/node_modules/next/node_modules/nested/package.json')));
  assert.equal(fs.existsSync(path.join(staged, 'node_modules')), false, 'root development dependencies must stay excluded');
  assert.equal(fs.existsSync(path.join(staged, 'other/node_modules')), false, 'undeclared nested dependencies must stay excluded');

  stageAppPackage('runtime-deps-denied', packageDir, ['runtime/server.js', 'node_modules/root-dev-only/package.json']);
  const denied = appPaths('runtime-deps-denied').current;
  assert.equal(fs.existsSync(path.join(denied, 'runtime/node_modules')), false);
  assert.equal(fs.existsSync(path.join(denied, 'node_modules')), false);

  console.log('App Store bundled runtime dependency staging verification passed.');
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}

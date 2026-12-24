import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { resolveSkyreverse } from './skyreverse-resolve.js';

const okFs = (executables) => ({
  statSync: () => ({ isFile: () => true }),
  constants: { X_OK: 1 },
  accessSync: (p) => {
    if (!executables.has(p)) throw new Error('ENOENT');
  },
});

const OWN = path.resolve('/Applications', 'Cortex Isolated Test.app', 'Contents', 'Resources', 'app', 'scripts', 'computer-mcp');

test('env override wins when executable', () => {
  const r = resolveSkyreverse({
    platform: 'darwin', ownDir: OWN, resourceUps: 3, repoRoot: '/repo',
    env: { SKYREVERSE_BIN: '/custom/skyreverse' },
    fsImpl: okFs(new Set(['/custom/skyreverse'])),
  });
  assert.deepEqual(r, { ok: true, binaryPath: '/custom/skyreverse', source: 'env' });
});

test('packaged copy detected by presence', () => {
  const packaged = path.resolve('/Applications', 'Cortex Isolated Test.app', 'Contents', 'Resources', 'skyreverse', 'skyreverse');
  const r = resolveSkyreverse({
    platform: 'darwin', ownDir: OWN, resourceUps: 3, repoRoot: '/repo', env: {},
    fsImpl: okFs(new Set([packaged])),
  });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'packaged');
  assert.equal(r.binaryPath, packaged);
});

test('dev checkout fallback for the MCP depth', () => {
  const checkout = path.resolve('/work', 'Cortex-AI', 'native', 'skyreverse', 'target', 'release', 'skyreverse');
  const r = resolveSkyreverse({
    platform: 'darwin', ownDir: '/work/Cortex-AI/scripts/computer-mcp',
    resourceUps: 3,
    repoRoot: '/work/Cortex-AI',
    env: {},
    fsImpl: okFs(new Set([checkout])),
  });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'checkout');
  assert.equal(r.binaryPath, checkout);
});

test('nothing found resolves to not-ok', () => {
  const r = resolveSkyreverse({
    platform: 'darwin', ownDir: OWN, resourceUps: 3, repoRoot: '/repo', env: {},
    fsImpl: okFs(new Set()),
  });
  assert.deepEqual(r, { ok: false, binaryPath: null, source: null });
});

test('non-executable override falls through to packaged', () => {
  const packaged = path.resolve('/res/skyreverse/skyreverse');
  const r = resolveSkyreverse({
    platform: 'darwin', ownDir: '/res/app/scripts/computer-mcp', resourceUps: 3, repoRoot: '/repo',
    env: { SKYREVERSE_BIN: '/custom/skyreverse' },
    fsImpl: okFs(new Set([packaged])),
  });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'packaged');
});

test('Windows resolves only a packaged exe, checkout exe or valid explicit override', () => {
  const resourcesPath = path.resolve('test resources');
  const repoRoot = path.resolve('test checkout');
  const packaged = path.join(resourcesPath, 'skyreverse', 'skyreverse.exe');
  const checkout = path.join(repoRoot, 'native', 'skyreverse', 'target', 'release', 'skyreverse.exe');
  const files = new Set([checkout, packaged]);
  const options = { platform: 'win32', repoRoot, env: {}, fsImpl: okFs(files) };
  assert.equal(resolveSkyreverse(options).binaryPath, checkout);
  assert.equal(resolveSkyreverse({ ...options, resourcesPath }).binaryPath, packaged);
  for (const SKYREVERSE_BIN of ['relative.exe', path.resolve('missing.exe'), packaged.slice(0, -4)]) {
    assert.equal(resolveSkyreverse({ ...options, resourcesPath, env: { SKYREVERSE_BIN } }).ok, false);
  }
  files.delete(packaged);
  assert.equal(resolveSkyreverse({ ...options, resourcesPath }).ok, false);
});

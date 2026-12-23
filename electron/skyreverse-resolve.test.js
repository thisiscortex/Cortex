import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { resolveSkyreverse } from './skyreverse-resolve.js';

const okFs = (executables) => ({
  constants: { X_OK: 1 },
  accessSync: (p) => {
    if (!executables.has(p)) throw new Error('ENOENT');
  },
});

const OWN = path.join('/Applications', 'Cortex Isolated Test.app', 'Contents', 'Resources', 'app', 'scripts', 'computer-mcp');

test('env override wins when executable', () => {
  const r = resolveSkyreverse({
    ownDir: OWN, resourceUps: 3, repoRoot: '/repo',
    env: { SKYREVERSE_BIN: '/custom/skyreverse' },
    fsImpl: okFs(new Set(['/custom/skyreverse'])),
  });
  assert.deepEqual(r, { ok: true, binaryPath: '/custom/skyreverse', source: 'env' });
});

test('packaged copy detected by presence', () => {
  const packaged = path.join('/Applications', 'Cortex Isolated Test.app', 'Contents', 'Resources', 'skyreverse', 'skyreverse');
  const r = resolveSkyreverse({
    ownDir: OWN, resourceUps: 3, repoRoot: '/repo', env: {},
    fsImpl: okFs(new Set([packaged])),
  });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'packaged');
  assert.equal(r.binaryPath, packaged);
});

test('dev checkout fallback for the MCP depth', () => {
  const checkout = path.join('/work', 'Cortex-AI', 'native', 'skyreverse', 'target', 'release', 'skyreverse');
  const r = resolveSkyreverse({
    ownDir: '/work/Cortex-AI/scripts/computer-mcp',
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
    ownDir: OWN, resourceUps: 3, repoRoot: '/repo', env: {},
    fsImpl: okFs(new Set()),
  });
  assert.deepEqual(r, { ok: false, binaryPath: null, source: null });
});

test('non-executable override falls through to packaged', () => {
  const packaged = '/res/skyreverse/skyreverse';
  const r = resolveSkyreverse({
    ownDir: '/res/app/scripts/computer-mcp', resourceUps: 3, repoRoot: '/repo',
    env: { SKYREVERSE_BIN: '/custom/skyreverse' },
    fsImpl: okFs(new Set([packaged])),
  });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'packaged');
});

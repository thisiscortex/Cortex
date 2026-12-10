'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  pruneSelectedWindowsDevelopmentCache,
  selectedWindowsDevelopmentCachePath,
} = require('./electron-dev-cache.cjs');

test('Windows launcher removes only the selected port webpack cache', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-electron-dev-cache-'));
  try {
    const selectedRoot = path.join(root, '.next-dev', '31000');
    const selectedCache = path.join(selectedRoot, 'cache');
    const otherCache = path.join(root, '.next-dev', '31001', 'cache');
    fs.mkdirSync(selectedCache, { recursive: true });
    fs.mkdirSync(otherCache, { recursive: true });
    fs.writeFileSync(path.join(selectedCache, 'pack.gz'), 'selected');
    fs.writeFileSync(path.join(otherCache, 'pack.gz'), 'other');
    fs.writeFileSync(path.join(selectedRoot, 'routes-manifest.json'), '{}');

    assert.equal(selectedWindowsDevelopmentCachePath(root, 31000), selectedCache);
    assert.deepEqual(pruneSelectedWindowsDevelopmentCache({
      root,
      port: 31000,
      platform: 'win32',
    }), { removed: true, path: selectedCache });
    assert.equal(fs.existsSync(selectedCache), false);
    assert.equal(fs.existsSync(path.join(selectedRoot, 'routes-manifest.json')), true);
    assert.equal(fs.readFileSync(path.join(otherCache, 'pack.gz'), 'utf8'), 'other');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('non-Windows launch leaves the existing development cache unchanged', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-electron-dev-cache-'));
  try {
    const cache = path.join(root, '.next-dev', '31000', 'cache');
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, 'pack.gz'), 'mac-cache');
    assert.deepEqual(pruneSelectedWindowsDevelopmentCache({
      root,
      port: 31000,
      platform: 'darwin',
    }), { removed: false, path: null });
    assert.equal(fs.readFileSync(path.join(cache, 'pack.gz'), 'utf8'), 'mac-cache');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cache cleanup rejects invalid ports and link-like path components', () => {
  assert.throws(
    () => selectedWindowsDevelopmentCachePath(path.resolve('fixture'), 0),
    /Invalid Electron development cache port/,
  );
  const root = path.resolve('fixture');
  assert.throws(() => pruneSelectedWindowsDevelopmentCache({
    root,
    port: 31000,
    platform: 'win32',
    filesystem: {
      lstatSync() {
        return { isSymbolicLink: () => true, isDirectory: () => true };
      },
    },
  }), /Refusing unsafe Electron development cache path/);
});

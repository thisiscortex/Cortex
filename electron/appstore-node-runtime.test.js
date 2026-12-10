const assert = require('node:assert/strict');
const test = require('node:test');
const {
  APPSTORE_NODE_VERSION,
  TARGETS,
  targetFor,
} = require('./appstore-node-runtime');

test('App Store Node archives are exact, architecture-specific official releases', () => {
  assert.equal(APPSTORE_NODE_VERSION, '24.22.2');
  assert.deepEqual(Object.keys(TARGETS), ['mac-arm64', 'mac-x64', 'windows-x64']);
  for (const [key, target] of Object.entries(TARGETS)) {
    assert.match(target.archive, /^node-v24\.22\.2-(?:darwin-(?:arm64|x64)\.tar\.gz|win-x64\.zip)$/);
    assert.match(target.sha256, /^[0-9a-f]{64}$/);
    const [platform, arch] = key.split('-');
    assert.equal(targetFor(platform, arch).archive, target.archive);
  }
  assert.throws(() => targetFor('windows', 'arm64'), /does not support/);
  assert.throws(() => targetFor('linux', 'x64'), /does not support/);
});

test('packaging keeps build-only runtime code out and product bootstrap code in', () => {
  const config = require('../electron-builder.config.cjs');
  const electronCopy = config.files.find((entry) => entry && typeof entry === 'object' && entry.to === 'electron');
  const productCopy = config.files.find((entry) => entry && typeof entry === 'object' && entry.to === 'lib/product');
  assert(electronCopy?.filter.includes('!appstore-node-runtime.js'));
  assert(electronCopy?.filter.includes('!appstore-bun-runtime.js'));
  assert.deepEqual(productCopy, { from: '../../lib/product', to: 'lib/product', filter: ['port-policy.js'] });
});

test('App Store bun archives are exact, architecture-specific official releases', () => {
  const bun = require('./appstore-bun-runtime');
  assert.match(bun.APPSTORE_BUN_VERSION, /^1\.3\.\d+$/);
  assert.deepEqual(Object.keys(bun.TARGETS), ['mac-arm64', 'mac-x64', 'windows-x64']);
  for (const [key, target] of Object.entries(bun.TARGETS)) {
    assert.match(target.archive, /^bun-(?:darwin-(?:aarch64|x64)|windows-x64)\.zip$/);
    assert.match(target.sha256, /^[0-9a-f]{64}$/);
    const [platform, arch] = key.split('-');
    assert.equal(bun.targetFor(platform, arch).archive, target.archive);
  }
  assert.throws(() => bun.targetFor('linux', 'x64'), /does not support/);
});

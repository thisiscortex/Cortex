'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMainWindowOptions } = require('./main-window-options');

test('workspace enables Chromium PDF rendering without renderer Node access', () => {
  const { webPreferences } = buildMainWindowOptions({ preloadPath: '/tmp/cortex-preload.js', productId: 'cortex' });
  assert.equal(webPreferences.plugins, true);
  assert.equal(webPreferences.nodeIntegration, false);
  assert.equal(webPreferences.contextIsolation, true);
});

test('normal workspace windows preserve Electron’s visible-by-default behavior', () => {
  const options = buildMainWindowOptions({ preloadPath: '/tmp/cortex-preload.js', productId: 'w3i', platform: 'win32' });

  assert.equal(Object.hasOwn(options, 'show'), false);
  assert.equal(options.width, 1280);
  assert.equal(options.height, 860);
  assert.equal(options.title, 'Web3Intelligence');
  assert.equal(options.webPreferences.preload, '/tmp/cortex-preload.js');
  assert.equal(options.webPreferences.sandbox, false);
  assert.deepEqual(options.webPreferences.additionalArguments, ['--app-product-id=w3i']);
});

test('Windows release smoke workspace windows start hidden explicitly', () => {
  const options = buildMainWindowOptions({
    preloadPath: '/tmp/cortex-preload.js',
    productId: 'cortex',
    hideForWindowsReleaseSmoke: true,
  });

  assert.equal(options.show, false);
});

test('workspace windows require an explicit resolved product id', () => {
  assert.throws(
    () => buildMainWindowOptions({ preloadPath: '/tmp/cortex-preload.js' }),
    /require a product id/,
  );
});

for (const platform of ['darwin', 'win32', 'linux']) {
  test(`${platform} workspace chrome preserves native window controls`, () => {
    const options = buildMainWindowOptions({ preloadPath: '/tmp/preload.js', productId: 'cortex', platform });
    assert.equal(options.titleBarStyle, platform === 'darwin' ? 'hidden' : undefined);
    assert.deepEqual(options.trafficLightPosition, platform === 'darwin' ? { x: 14, y: 19 } : undefined);
    assert.equal(options.webPreferences.additionalArguments.includes('--cortex-integrated-titlebar'), platform === 'darwin');
    assert.notEqual(options.frame, false);
  });
}

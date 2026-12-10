'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  buildExtensionInstallReview,
  createExtensionInstallIcon,
  extensionInstallIconPath,
  extensionPublisher,
} = require('./extension-install-review');

function metaMaskInspection(overrides = {}) {
  return {
    manifest: {
      author: 'https://metamask.io',
      icons: { 48: 'images/icon-48.png', 128: 'images/icon-128.png' },
    },
    normalized: {
      name: 'MetaMask',
      version: '13.45.1.0',
      description: "The world's most trusted crypto wallet",
    },
    compatibility: { status: 'blocked' },
    permissions: ['activeTab', 'storage'],
    hostPermissions: ['https://*/*'],
    scan: { warnings: ['A technical compatibility warning.'] },
    ...overrides,
  };
}

test('extension install review stays short, neutral, and publisher branded', () => {
  const review = buildExtensionInstallReview({
    inspection: metaMaskInspection(),
    meta: { source: 'chrome-web-store' },
  });

  assert.equal(review.type, 'none');
  assert.equal(review.message, 'Install MetaMask?');
  assert.deepEqual(review.buttons, ['Cancel', 'Install']);
  assert.equal(review.cancelId, 0);
  assert.equal(review.defaultId, 0);
  assert.equal(
    review.detail,
    "Publisher: metamask.io\nVersion: 13.45.1.0\n\nThe world's most trusted crypto wallet",
  );
  assert.doesNotMatch(review.detail, /permissions|compatibility|warning/i);
});

test('publisher and description fallbacks remain bounded and honest', () => {
  assert.equal(extensionPublisher({ author: { name: 'Example Labs' } }), 'Example Labs');
  assert.equal(extensionPublisher({ homepage_url: 'https://www.example.com/product' }), 'example.com');
  assert.equal(extensionPublisher({}, { source: 'local-unpacked' }), 'Not provided');

  const review = buildExtensionInstallReview({
    inspection: metaMaskInspection({
      manifest: {},
      normalized: {
        name: 'Example',
        version: '',
        description: 'word '.repeat(100),
      },
      compatibility: { status: 'supported' },
    }),
  });
  assert.equal(review.defaultId, 1);
  assert.match(review.detail, /^Publisher: Not provided\nVersion: Not provided\n\n/);
  assert(review.detail.length < 310);
  assert(review.detail.endsWith('…'));
});

test('extension install icon uses the largest contained manifest image', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-extension-review-'));
  try {
    const images = path.join(root, 'images');
    fs.mkdirSync(images);
    fs.writeFileSync(path.join(images, 'icon-48.png'), Buffer.from('small'));
    fs.writeFileSync(path.join(images, 'icon-128.png'), Buffer.from('large'));
    fs.writeFileSync(path.join(root, 'outside.png'), Buffer.from('outside'));

    const manifest = { icons: { 48: 'images/icon-48.png', 128: 'images/icon-128.png' } };
    const expectedIconPath = fs.realpathSync(path.join(images, 'icon-128.png'));
    assert.equal(extensionInstallIconPath(root, manifest), expectedIconPath);
    assert.equal(extensionInstallIconPath(root, { icons: { 128: '../outside.png' } }), null);

    let loadedPath = '';
    const icon = { isEmpty: () => false };
    assert.equal(createExtensionInstallIcon({
      sourcePath: root,
      manifest,
      nativeImage: {
        createFromPath(iconPath) {
          loadedPath = iconPath;
          return icon;
        },
      },
    }), icon);
    assert.equal(loadedPath, expectedIconPath);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

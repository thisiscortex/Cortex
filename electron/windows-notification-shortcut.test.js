'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { ensureWindowsNotificationShortcut } = require('./windows-notification-shortcut');

function fixture(seed = {}) {
  const links = new Map(Object.entries(seed));
  const writes = [];
  const app = { isPackaged: true, getName: () => 'Cortex', getPath: key => key === 'exe' ? path.resolve('Cortex.exe') : path.resolve('fixture-app-data') };
  const options = { app, appUserModelId: 'com.local.cortex', platform: 'win32',
    fs: { mkdirSync() {}, existsSync: file => links.has(file) },
    shell: {
      readShortcutLink: file => links.get(file),
      writeShortcutLink(file, operation, details) {
        writes.push({ file, operation, details });
        links.set(file, { ...links.get(file), ...details });
        return true;
      },
    },
  };
  const shortcut = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Cortex.lnk');
  return { links, writes, options, shortcut };
}

test('new packaged shortcuts use the selected product identity; subsequent reads do not rewrite', () => {
  const f = fixture();
  assert.equal(ensureWindowsNotificationShortcut(f.options), true);
  assert.equal(f.links.get(f.shortcut).appUserModelId, 'com.local.cortex');
  assert.equal(f.links.get(f.shortcut).target, f.options.app.getPath('exe'));
  assert.equal(ensureWindowsNotificationShortcut(f.options), true);
  assert.equal(f.writes.length, 1);
  f.options.app.getName = () => 'Web3Intelligence';
  f.options.appUserModelId = 'com.appfactory123.w3i';
  assert.equal(ensureWindowsNotificationShortcut(f.options), true);
  assert.equal(f.writes.at(-1).details.appUserModelId, 'com.appfactory123.w3i');
});

test('legacy shortcuts keep their launch details while their missing identity is repaired', () => {
  const f = fixture();
  f.links.set(f.shortcut, { target: f.options.app.getPath('exe'), args: '--existing', cwd: 'existing', icon: 'existing.ico' });
  assert.equal(ensureWindowsNotificationShortcut(f.options), true);
  assert.deepEqual(f.writes[0].details, { appUserModelId: 'com.local.cortex' });
  assert.equal(f.links.get(f.shortcut).args, '--existing');
});

test('a shortcut to another executable is preserved and a product-specific alternative is created', () => {
  const f = fixture();
  const foreign = { target: path.resolve('another.exe'), appUserModelId: 'another.id' };
  f.links.set(f.shortcut, foreign);
  assert.equal(ensureWindowsNotificationShortcut(f.options), true);
  assert.equal(f.links.get(f.shortcut), foreign);
  assert.equal(path.basename(f.writes[0].file), 'Cortex (com.local.cortex).lnk');
});

test('macOS, Linux and development never create notification shortcuts; failed writes fail closed', () => {
  for (const platform of ['darwin', 'linux']) {
    const f = fixture();
    assert.equal(ensureWindowsNotificationShortcut({ ...f.options, platform }), true);
    assert.equal(f.writes.length, 0);
  }
  const f = fixture();
  f.options.app.isPackaged = false;
  assert.equal(ensureWindowsNotificationShortcut(f.options), true);
  assert.equal(f.writes.length, 0);
  f.options.app.isPackaged = true;
  f.options.shell.writeShortcutLink = () => false;
  assert.equal(ensureWindowsNotificationShortcut(f.options), false);
  assert.equal(ensureWindowsNotificationShortcut({ ...f.options, appUserModelId: '../invalid' }), false);
});

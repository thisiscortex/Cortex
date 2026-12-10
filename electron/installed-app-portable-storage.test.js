'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createInstalledAppPortableStorage, __testUtils } = require('./installed-app-portable-storage');

const APP_ID = '12345678-1234-4123-8123-123456789abc';
const OTHER_ID = '22345678-1234-4123-8123-123456789abc';

test('portable storage persists JSON transactions across runtime instances and revisions', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-portable-'));
  const root = path.join(fixture, 'installed-apps');
  try {
    const first = createInstalledAppPortableStorage({ root });
    assert.deepEqual(first.handle(APP_ID, { action: 'get', key: 'counter' }), { exists: false, value: undefined, revision: 0 });
    assert.deepEqual(first.handle(APP_ID, { action: 'set', key: 'counter', value: { count: 1 } }), { revision: 1, changed: true });
    assert.deepEqual(first.handle(APP_ID, {
      action: 'transaction',
      transaction: {
        expectedRevision: 1,
        operations: [
          { type: 'set', key: 'counter', value: { count: 2 } },
          { type: 'set', key: 'prefs.theme', value: 'dark' },
        ],
      },
    }), { revision: 2, changed: true });
    assert.throws(() => first.handle(APP_ID, {
      action: 'transaction', transaction: { expectedRevision: 1, operations: [{ type: 'set', key: 'counter', value: 3 }] },
    }), (error) => error.code === 'INSTALLED_APP_STORAGE_CONFLICT');

    const relaunched = createInstalledAppPortableStorage({ root });
    assert.deepEqual(relaunched.handle(APP_ID, { action: 'get', key: 'counter' }), { exists: true, value: { count: 2 }, revision: 2 });
    assert.deepEqual(relaunched.handle(APP_ID, { action: 'keys', prefix: 'prefs.' }), { keys: ['prefs.theme'], revision: 2 });
    assert.deepEqual(relaunched.handle(APP_ID, { action: 'info' }), { version: 1, revision: 2, keyCount: 2, maxBytes: __testUtils.MAX_STORE_BYTES });
    assert.deepEqual(relaunched.handle(APP_ID, { action: 'delete', key: 'prefs.theme' }), { revision: 3, changed: true });
    assert.deepEqual(relaunched.handle(APP_ID, { action: 'delete', key: 'missing' }), { revision: 3, changed: false });

    const file = path.join(root, 'portable-data', APP_ID, 'store.json');
    assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

test('portable storage bounds values, keys, operations, tampering and app-scoped removal', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-portable-policy-'));
  const root = path.join(fixture, 'installed-apps');
  try {
    const store = createInstalledAppPortableStorage({ root });
    assert.throws(() => store.handle(APP_ID, { action: 'set', key: '../escape', value: 1, extra: true }), (error) => error.code === 'INSTALLED_APP_STORAGE_REQUEST_INVALID');
    assert.throws(() => store.handle(APP_ID, { action: 'set', key: 'bad\nkey', value: 1 }), (error) => error.code === 'INSTALLED_APP_STORAGE_KEY_INVALID');
    assert.throws(() => store.handle(APP_ID, { action: 'set', key: 'big', value: 'x'.repeat(__testUtils.MAX_VALUE_BYTES) }), (error) => error.code === 'INSTALLED_APP_STORAGE_VALUE_TOO_LARGE');
    assert.throws(() => store.handle(APP_ID, { action: 'transaction', transaction: { operations: new Array(65).fill({ type: 'delete', key: 'x' }) } }), (error) => error.code === 'INSTALLED_APP_STORAGE_TRANSACTION_INVALID');
    assert.throws(() => store.handle(APP_ID, { action: 'set', key: 'bigint', value: 1n }), (error) => error.code === 'INSTALLED_APP_STORAGE_VALUE_INVALID');

    store.handle(APP_ID, { action: 'set', key: 'keep', value: true });
    store.handle(OTHER_ID, { action: 'set', key: 'other', value: true });
    assert.equal(store.remove(APP_ID), true);
    assert.equal(store.handle(APP_ID, { action: 'get', key: 'keep' }).exists, false);
    assert.equal(store.handle(OTHER_ID, { action: 'get', key: 'other' }).value, true);

    const appDirectory = path.join(root, 'portable-data', APP_ID);
    fs.symlinkSync(path.join(root, 'portable-data', OTHER_ID), appDirectory);
    assert.throws(() => store.handle(APP_ID, { action: 'get', key: 'other' }), (error) => error.code === 'INSTALLED_APP_STORAGE_UNSAFE');
    fs.unlinkSync(appDirectory);
    fs.mkdirSync(appDirectory);
    fs.writeFileSync(path.join(appDirectory, 'store.json'), '{not-json');
    assert.throws(() => store.handle(APP_ID, { action: 'info' }), (error) => error.code === 'INSTALLED_APP_STORAGE_CORRUPT');
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

test('portable storage recovers a dead writer lock and refuses a symlinked lock', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-portable-lock-'));
  const root = path.join(fixture, 'installed-apps');
  try {
    const store = createInstalledAppPortableStorage({ root });
    store.handle(APP_ID, { action: 'set', key: 'initial', value: true });
    const appDirectory = path.join(root, 'portable-data', APP_ID);
    const lock = path.join(appDirectory, '.store.lock');
    fs.writeFileSync(lock, `${JSON.stringify({ pid: 99_999_999, createdAt: Date.now() })}\n`, { mode: 0o600 });
    assert.deepEqual(store.handle(APP_ID, { action: 'set', key: 'after-crash', value: true }), { revision: 2, changed: true });
    assert.equal(fs.existsSync(lock), false);

    fs.symlinkSync(path.join(appDirectory, 'store.json'), lock);
    assert.throws(
      () => store.handle(APP_ID, { action: 'set', key: 'unsafe', value: true }),
      (error) => error.code === 'INSTALLED_APP_STORAGE_UNSAFE',
    );
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createInstalledAppPrivileges } = require('./installed-app-privileges');

test('native notification IPC requires level 2 and resolves only after Electron shows it', async () => {
  const handlers = new Map();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-notification-'));
  const hash = 'a'.repeat(64);
  let record = { id: '12345678-1234-4123-8123-123456789abc', title: 'Notes', snapshotHash: hash, grant: { level: 1, hash, noPromptActions: [] } };
  let created;
  class FakeNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options = options; created = this; }
    show() { process.nextTick(() => this.emit('show')); }
  }
  const privileges = createInstalledAppPrivileges({
    dialog: {},
    globalShortcut: { register: () => true, unregister() {} },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
    Menu: { buildFromTemplate: () => ({}) },
    Notification: FakeNotification,
    Tray: class {},
    root,
    boundApp: () => ({ id: record.id, window: { isDestroyed: () => false } }),
    readApp: () => record,
    iconImage: () => ({ fixture: true }),
    openApp: async () => {},
  });
  privileges.registerIpc();
  const show = handlers.get('installed-app:notification-show');
  await assert.rejects(show({}, { title: 'Denied' }), /permission level 2/i);
  record = { ...record, grant: { ...record.grant, level: 2 } };
  assert.deepEqual(await show({}, { title: 'Desktop title', body: 'Desktop body' }), { shown: true });
  assert.equal(created.options.title, 'Desktop title');
  assert.equal(created.options.body, 'Desktop body');
  assert.match(fs.readFileSync(path.join(root, 'audit', `${record.id}.ndjson`), 'utf8'), /"outcome":"shown"/);
  privileges.dispose();
  fs.rmSync(root, { recursive: true, force: true });
});

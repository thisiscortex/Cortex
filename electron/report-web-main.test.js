'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  REPORT_WEB_PARTITION,
  REPORT_WEB_UPSTREAM_COMMIT,
  createReportWebController,
} = require('./report-web-main');

class FakeWebContents extends EventEmitter {
  constructor() { super(); this.id = 20; }
  setWindowOpenHandler(handler) { this.openHandler = handler; }
}

class FakeWindow extends EventEmitter {
  static created = [];
  constructor(options) {
    super();
    this.options = options;
    this.webContents = new FakeWebContents();
    this.destroyed = false;
    FakeWindow.created.push(this);
  }
  isDestroyed() { return this.destroyed; }
  setMenu() {}
  setTitle() {}
  show() {}
  focus() {}
  async loadURL(url) { this.loadedUrl = url; }
  destroy() { this.destroyed = true; this.emit('closed'); }
}

test('Web3 Accountant is entitlement gated, fixed-origin, sandboxed, and locally removable', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'report-web-'));
  const handlers = new Map();
  const ipcMain = {
    handle: (name, handler) => handlers.set(name, handler),
    removeHandler: (name) => handlers.delete(name),
  };
  const productSession = {
    cleared: 0,
    setPermissionRequestHandler(handler) { this.requestHandler = handler; },
    setPermissionCheckHandler(handler) { this.checkHandler = handler; },
    async clearStorageData() { this.cleared += 1; },
    async clearCache() {},
  };
  const mainWindow = { isDestroyed: () => false, webContents: { id: 7 } };
  let subscriptionChecks = 0;
  FakeWindow.created = [];
  const controller = createReportWebController({
    BrowserWindow: FakeWindow,
    ipcMain,
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    shell: { openExternal: async () => {} },
    session: {
      fromPartition: (partition) => {
        assert.equal(partition, REPORT_WEB_PARTITION);
        return productSession;
      },
    },
    getMainWindow: () => mainWindow,
    getAppUrl: () => 'http://127.0.0.1:3100',
    storageDir: root,
    appUrl: 'http://127.0.0.1:43127/app',
    requireSubscription: async () => { subscriptionChecks += 1; },
  });
  const event = { sender: { id: 7 } };
  assert.equal((await handlers.get('report-web-status')(event)).installed, false);
  assert.equal((await handlers.get('report-web-install')(event)).installed, true);
  assert.equal(subscriptionChecks, 1);
  const receipt = JSON.parse(fs.readFileSync(path.join(root, 'report-web-install.json'), 'utf8'));
  assert.equal(receipt.upstreamCommit, REPORT_WEB_UPSTREAM_COMMIT);

  const opened = await handlers.get('report-web-open')(event);
  assert.equal(opened.open, true);
  assert.equal(subscriptionChecks, 2);
  const created = FakeWindow.created[0];
  assert.equal(created.loadedUrl, 'http://127.0.0.1:43127/');
  assert.equal(created.options.webPreferences.partition, REPORT_WEB_PARTITION);
  assert.equal(created.options.webPreferences.sandbox, true);
  assert.equal(created.options.webPreferences.nodeIntegration, false);
  assert.equal(created.options.webPreferences.preload, undefined);
  assert.equal(created.options.webPreferences.devTools, false);
  assert.equal(productSession.checkHandler(), false);

  let prevented = false;
  created.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'https://example.com/escape');
  assert.equal(prevented, true);
  assert.deepEqual(created.webContents.openHandler({ url: 'https://example.com/help' }), { action: 'deny' });

  const removed = await handlers.get('report-web-uninstall')(event);
  assert.equal(removed.installed, false);
  assert.equal(productSession.cleared, 1);
  assert.equal(fs.existsSync(path.join(root, 'report-web-install.json')), false);
  controller.dispose();
  assert.equal(handlers.size, 0);
});

test('Web3 Accountant rejects non-workspace senders and unsafe app origins', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'report-web-sender-'));
  const handlers = new Map();
  const options = {
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) },
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    shell: {},
    session: { fromPartition: () => ({}) },
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 7 } }),
    getAppUrl: () => 'http://127.0.0.1:3100',
    storageDir: root,
    requireSubscription: async () => {},
  };
  const controller = createReportWebController({ ...options, appUrl: 'https://report.example/' });
  assert.throws(() => handlers.get('report-web-status')({ sender: { id: 99 } }), /only be managed/);
  controller.dispose();
  assert.throws(() => createReportWebController({ ...options, appUrl: 'http://report.example/' }), /fixed HTTPS origin/);
  assert.throws(() => createReportWebController({ ...options, appUrl: 'https://user:pass@report.example/' }), /fixed HTTPS origin/);
});

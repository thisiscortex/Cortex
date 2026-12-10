'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  W3I_HEDGE_FUND_LEGACY_PARTITION,
  createW3iHedgeFundController,
} = require('./w3i-hedge-fund-main');

class FakeWebContents extends EventEmitter {
  constructor() {
    super();
    this.url = '';
    this.windowOpenHandler = null;
    this.executedScripts = [];
  }

  setWindowOpenHandler(handler) {
    this.windowOpenHandler = handler;
  }

  getURL() {
    return this.url;
  }

  async executeJavaScript(source) {
    this.executedScripts.push(source);
    return true;
  }
}

class FakeBrowserWindow extends EventEmitter {
  static created = [];

  constructor(options) {
    super();
    this.options = options;
    this.webContents = new FakeWebContents();
    this.destroyed = false;
    this.visible = false;
    this.loadedFile = null;
    this.loadedUrl = null;
    FakeBrowserWindow.created.push(this);
  }

  isDestroyed() { return this.destroyed; }
  setMenu() {}
  setTitle(title) { this.title = title; }
  show() { this.visible = true; }
  focus() { this.focused = true; }
  async loadFile(file) {
    this.loadedFile = file;
    this.webContents.url = `file://${file}`;
  }
  async loadURL(url) {
    this.loadedUrl = url;
    this.webContents.url = url;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('closed');
  }
}

test('W3I Hedge Fund uses Cortex MetaMask while preserving the shared browser profile on uninstall', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-hedge-fund-main-'));
  const runtimeDir = path.join(root, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(path.join(runtimeDir, 'index.html'), '<div id="root"></div>');
  fs.writeFileSync(path.join(runtimeDir, 'bundle.js'), 'document.body.dataset.ready = "true";');
  fs.writeFileSync(path.join(runtimeDir, 'manifest.json'), JSON.stringify({ version: '0.1.0-test' }));

  const handlers = new Map();
  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
  };
  const productSession = {
    clearStorageCalls: 0,
    clearCacheCalls: 0,
    async clearStorageData() { this.clearStorageCalls += 1; },
    async clearCache() { this.clearCacheCalls += 1; },
  };
  const partitions = [];
  const electronSession = {
    fromPartition(partition) {
      partitions.push(partition);
      return productSession;
    },
  };
  const openedExternal = [];
  let subscriptionChecks = 0;
  let dialogResponse = 1;
  let popupCalls = 0;
  let popupParent = null;
  let registeredRuntime = null;
  let unregisteredRuntime = null;
  const browserPartition = 'persist:cortex-test-browser';
  const internalBrowser = {
    extensionPartition: () => browserPartition,
    registerLoopbackAppRuntime: (id, rootPath) => { registeredRuntime = { id, rootPath }; },
    unregisterLoopbackAppRuntime: (id, rootPath) => {
      unregisteredRuntime = { id, rootPath };
      return true;
    },
    loopbackAppRuntimeUrl: (id) => `http://127.0.0.1:3221/_cortex/apps/${id}/index.html`,
    getMetaMaskExtensionStatus: async () => ({ installed: true, enabled: true, loaded: true, ready: true }),
    installMetaMaskExtension: async () => ({ installed: true, enabled: true, loaded: true, ready: true }),
    enableMetaMaskExtension: async () => ({ installed: true, enabled: true, loaded: true, ready: true }),
    reloadMetaMaskExtension: async () => ({ installed: true, enabled: true, loaded: true, ready: true }),
    openMetaMaskInstallPage: async () => {},
    openMetaMaskExtensionPopup: async (parentWindow) => {
      popupCalls += 1;
      popupParent = parentWindow;
      return { opened: true };
    },
  };
  FakeBrowserWindow.created = [];

  const controller = createW3iHedgeFundController({
    BrowserWindow: FakeBrowserWindow,
    ipcMain,
    dialog: { showMessageBox: async () => ({ response: dialogResponse }) },
    shell: { openExternal: async (url) => { openedExternal.push(url); } },
    session: electronSession,
    internalBrowser,
    getMainWindow: () => undefined,
    getAppUrl: () => 'http://127.0.0.1:3100',
    storageDir: root,
    runtimeDir,
    requireSubscription: async () => { subscriptionChecks += 1; },
  });

  assert.equal(controller.status().available, true);
  assert.equal(controller.status().installed, false);
  const installed = await handlers.get('w3i-hedge-fund-install')();
  assert.equal(installed.installed, true);
  assert.equal(subscriptionChecks, 1);

  const opened = await handlers.get('w3i-hedge-fund-open')();
  assert.equal(opened.open, true);
  assert.equal(subscriptionChecks, 2);
  assert.equal(FakeBrowserWindow.created.length, 1);
  const productWindow = FakeBrowserWindow.created[0];
  assert.equal(productWindow.loadedFile, null);
  assert.equal(productWindow.loadedUrl, 'http://127.0.0.1:3221/_cortex/apps/w3i-hedge-fund/index.html');
  assert.deepEqual(registeredRuntime, { id: 'w3i-hedge-fund', rootPath: runtimeDir });
  assert.equal(productWindow.options.webPreferences.partition, browserPartition);
  assert.equal(path.basename(productWindow.options.webPreferences.preload), 'w3i-hedge-fund-preload.js');
  assert.equal(productWindow.options.webPreferences.contextIsolation, true);
  assert.equal(productWindow.options.webPreferences.nodeIntegration, false);
  assert.equal(productWindow.options.webPreferences.sandbox, true);
  assert.equal(productWindow.options.webPreferences.devTools, false);
  assert.deepEqual(productWindow.webContents.windowOpenHandler({ url: 'javascript:alert(1)' }), { action: 'deny' });
  assert.deepEqual(productWindow.webContents.windowOpenHandler({ url: 'https://example.com/wallet' }), { action: 'deny' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(openedExternal, ['https://example.com/wallet']);

  assert.deepEqual(
    await handlers.get('w3i-hedge-fund-open-metamask')({ sender: productWindow.webContents }),
    { opened: true },
  );
  assert.equal(popupCalls, 1);
  assert.equal(popupParent, productWindow);
  await assert.rejects(
    handlers.get('w3i-hedge-fund-open-metamask')({ sender: new FakeWebContents() }),
    (error) => error?.code === 'W3I_HEDGE_FUND_POPUP_FORBIDDEN',
  );

  const uninstalled = await handlers.get('w3i-hedge-fund-uninstall')();
  assert.equal(uninstalled.installed, false);
  assert.equal(productSession.clearStorageCalls, 1);
  assert.equal(productSession.clearCacheCalls, 1);
  assert.ok(partitions.every((partition) => partition === W3I_HEDGE_FUND_LEGACY_PARTITION));
  assert.equal(productWindow.destroyed, true);

  dialogResponse = 0;
  const cancelledInstall = await handlers.get('w3i-hedge-fund-install')();
  assert.equal(cancelledInstall.cancelled, true);
  assert.equal(controller.status().installed, false);

  controller.dispose();
  assert.deepEqual(unregisteredRuntime, { id: 'w3i-hedge-fund', rootPath: runtimeDir });
  assert.equal(handlers.size, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('W3I Hedge Fund guides installation when Cortex Browser MetaMask is missing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-hedge-fund-metamask-'));
  const runtimeDir = path.join(root, 'runtime');
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(path.join(runtimeDir, 'index.html'), '<div id="root"></div>');
  fs.writeFileSync(path.join(runtimeDir, 'bundle.js'), 'document.body.dataset.ready = "true";');
  fs.writeFileSync(path.join(runtimeDir, 'manifest.json'), JSON.stringify({ version: '0.1.0-test' }));

  const handlers = new Map();
  const responses = [1];
  const dialogs = [];
  let walletReady = false;
  let installCalls = 0;
  const controller = createW3iHedgeFundController({
    BrowserWindow: FakeBrowserWindow,
    ipcMain: {
      handle(channel, handler) { handlers.set(channel, handler); },
      removeHandler(channel) { handlers.delete(channel); },
    },
    dialog: {
      showMessageBox: async (_owner, options) => {
        dialogs.push(options);
        return { response: responses.shift() ?? 0 };
      },
    },
    shell: { openExternal: async () => {} },
    session: { fromPartition: () => ({ clearStorageData: async () => {}, clearCache: async () => {} }) },
    internalBrowser: {
      extensionPartition: () => 'persist:cortex-test-browser',
      registerLoopbackAppRuntime: () => {},
      unregisterLoopbackAppRuntime: () => true,
      loopbackAppRuntimeUrl: (id) => `http://127.0.0.1:3221/_cortex/apps/${id}/index.html`,
      getMetaMaskExtensionStatus: async () => ({
        installed: walletReady,
        enabled: walletReady,
        loaded: walletReady,
        ready: walletReady,
      }),
      installMetaMaskExtension: async () => {
        installCalls += 1;
        walletReady = true;
        return { installed: true, enabled: true, loaded: true, ready: true };
      },
      enableMetaMaskExtension: async () => ({ installed: true, enabled: true, loaded: true, ready: true }),
      reloadMetaMaskExtension: async () => ({ installed: true, enabled: true, loaded: true, ready: true }),
      openMetaMaskInstallPage: async () => {},
      openMetaMaskExtensionPopup: async () => ({ opened: true }),
    },
    getMainWindow: () => undefined,
    getAppUrl: () => 'http://127.0.0.1:3100',
    storageDir: root,
    runtimeDir,
    requireSubscription: async () => {},
  });

  await handlers.get('w3i-hedge-fund-install')();
  const opened = await handlers.get('w3i-hedge-fund-open')();
  assert.equal(opened.open, true);
  assert.equal(installCalls, 1);
  assert.equal(dialogs.length, 1);
  assert.equal(FakeBrowserWindow.created.at(-1).options.webPreferences.partition, 'persist:cortex-test-browser');

  controller.dispose();
  fs.rmSync(root, { recursive: true, force: true });
});

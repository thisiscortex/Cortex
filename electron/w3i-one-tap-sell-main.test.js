'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { WALLET_PROVIDERS, createW3iOneTapSellController, loopbackSurface } = require('./w3i-one-tap-sell-main');

function fixture() {
  const handlers = new Map();
  const opened = [];
  const external = [];
  const walletCalls = [];
  const walletStatus = new Map();
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.events = new Map();
      this.webContents = new EventEmitter();
      this.webContents.id = 51;
      this.webContents.executedScripts = [];
      this.webContents.setWindowOpenHandler = (handler) => { this.windowOpen = handler; };
      this.webContents.reload = () => { this.reloads = (this.reloads || 0) + 1; };
      this.webContents.executeJavaScript = async (source) => {
        this.webContents.executedScripts.push(source);
        return true;
      };
      opened.push(this);
    }
    setMenu() {}
    on(name, handler) { this.events.set(name, handler); }
    once(name, handler) { this.events.set(name, handler); }
    setTitle() {}
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    show() {}
    focus() {}
    restore() {}
    destroy() { this.destroyed = true; this.events.get('closed')?.(); }
    async loadURL(url) { this.url = url; this.webContents.emit('dom-ready'); this.events.get('ready-to-show')?.(); }
  }
  const ready = { installed: true, enabled: true, loaded: true, ready: true };
  const controller = createW3iOneTapSellController({
    BrowserWindow: FakeWindow,
    ipcMain: {
      handle: (name, handler) => handlers.set(name, handler),
      removeHandler: (name) => handlers.delete(name),
    },
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    shell: { openExternal: async (url) => { external.push(url); } },
    internalBrowser: {
      extensionPartition: () => 'persist:w3i-browser',
      getChromeWebStoreExtensionStatus: async (id, name) => {
        walletCalls.push(['status', id, name]);
        return walletStatus.get(id) || ready;
      },
      installChromeWebStoreExtension: async (id, url, name) => {
        walletCalls.push(['install', id, url, name]);
        walletStatus.set(id, ready);
        return ready;
      },
      enableChromeWebStoreExtension: async (id, name) => { walletCalls.push(['enable', id, name]); return ready; },
      reloadChromeWebStoreExtension: async (id, name) => { walletCalls.push(['reload', id, name]); return ready; },
      openChromeWebStoreExtensionInstallPage: async (id, url) => { walletCalls.push(['setup', id, url]); },
      openChromeWebStoreExtensionPopup: async (id, name) => { walletCalls.push(['popup', id, name]); return { opened: true }; },
    },
    getMainWindow: () => undefined,
  });
  return { controller, external, handlers, opened, walletCalls, walletStatus };
}

test('W3I One Tap Sell opens only its managed loopback surface in the W3I Browser wallet partition', async () => {
  const item = fixture();
  assert.equal(loopbackSurface('http://127.0.0.1:4851/launch?ticket=abc').port, '4851');
  assert.throws(() => loopbackSurface('https://sell.example/'), /managed loopback/);
  assert.throws(() => loopbackSurface('http://localhost:4851/'), /managed loopback/);

  assert.deepEqual(await item.controller.openSurface({
    appId: 'w3i-one-tap-sell',
    surface: 'window',
    resolved: { url: 'http://127.0.0.1:4851/launch?ticket=abc', title: 'ignored' },
  }), { open: true });
  const window = item.opened[0];
  assert.equal(window.options.webPreferences.partition, 'persist:w3i-browser');
  assert.equal(window.options.webPreferences.sandbox, true);
  assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.equal(window.options.webPreferences.devTools, false);
  assert.match(window.options.webPreferences.preload, /w3i-one-tap-sell-preload\.js$/);
  assert.equal(window.url, 'http://127.0.0.1:4851/launch?ticket=abc');
  assert.equal(window.webContents.executedScripts.length, 1);
  assert.match(window.webContents.executedScripts[0], /w3i:wallet-request-pending/);

  assert.deepEqual(await item.handlers.get('w3i-one-tap-sell-ensure-wallet')({ sender: window.webContents }, 'sol'), { ready: true });
  assert.deepEqual(await item.handlers.get('w3i-one-tap-sell-open-wallet')({ sender: window.webContents }, 'sol'), { opened: true });
  await assert.rejects(
    item.handlers.get('w3i-one-tap-sell-open-wallet')({ sender: { id: 99 } }, 'evm'),
    (error) => error?.code === 'W3I_ONE_TAP_SELL_EVM_POPUP_FORBIDDEN',
  );
  assert.throws(
    () => item.handlers.get('w3i-one-tap-sell-open-wallet')({ sender: window.webContents }, 'other'),
    (error) => error?.code === 'W3I_ONE_TAP_SELL_WALLET_INVALID',
  );
  assert.deepEqual(window.windowOpen({ url: 'https://etherscan.io/tx/0x1' }), { action: 'deny' });
  assert.deepEqual(window.windowOpen({ url: 'https://solscan.io/tx/abc' }), { action: 'deny' });
  assert.deepEqual(window.windowOpen({ url: 'https://suiexplorer.com/txblock/abc' }), { action: 'deny' });
  assert.deepEqual(window.windowOpen({ url: 'https://mempool.space/tx/abc' }), { action: 'deny' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(item.external, [
    'https://etherscan.io/tx/0x1',
    'https://solscan.io/tx/abc',
    'https://suiexplorer.com/txblock/abc',
    'https://mempool.space/tx/abc',
  ]);
  assert.deepEqual(window.windowOpen({ url: 'https://evil.example/' }), { action: 'deny' });
  item.controller.dispose();
  assert.equal(item.handlers.has('w3i-one-tap-sell-ensure-wallet'), false);
  assert.equal(item.handlers.has('w3i-one-tap-sell-open-wallet'), false);
});

test('W3I One Tap Sell pins every wallet provider to its official store identity', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(WALLET_PROVIDERS).map(([key, value]) => [key, value.extensionId])), {
    evm: 'nkbihfbeogaeaoehlefnkodbefgpgknn',
    sol: 'bfnaelmomeimhlpmgjnjophhpkkoljpa',
    sui: 'opcgpfmipidbgpenhmajoajpbobppdil',
    btc: 'ppbibelpcjmhbdihakflkdcoccbgbkpo',
  });
  for (const descriptor of Object.values(WALLET_PROVIDERS)) {
    const url = new URL(descriptor.storeUrl);
    assert.equal(url.hostname, 'chromewebstore.google.com');
    assert.equal(url.pathname.endsWith(`/${descriptor.extensionId}`), true);
  }
});

test('W3I One Tap Sell installs a fixed wallet and reloads before provider use', async () => {
  const item = fixture();
  await item.controller.openSurface({
    appId: 'w3i-one-tap-sell',
    surface: 'window',
    resolved: { url: 'http://127.0.0.1:4851/launch?ticket=abc' },
  });
  const phantomId = 'bfnaelmomeimhlpmgjnjophhpkkoljpa';
  item.walletStatus.set(phantomId, { installed: false, enabled: false, loaded: false, ready: false });
  assert.deepEqual(
    await item.handlers.get('w3i-one-tap-sell-ensure-wallet')({ sender: item.opened[0].webContents }, 'sol'),
    { ready: false, reloading: true },
  );
  assert.equal(item.opened[0].reloads, 1);
  assert.ok(item.walletCalls.some((call) => call[0] === 'install' && call[1] === phantomId));
});

test('W3I One Tap Sell refuses another product or Settings surface', async () => {
  const item = fixture();
  await assert.rejects(
    item.controller.openSurface({ appId: 'other', surface: 'window', resolved: { url: 'http://127.0.0.1:4851/' } }),
    (error) => error?.code === 'W3I_ONE_TAP_SELL_SURFACE_INVALID',
  );
  await assert.rejects(
    item.controller.openSurface({ appId: 'w3i-one-tap-sell', surface: 'settings', resolved: { url: 'http://127.0.0.1:4851/' } }),
    (error) => error?.code === 'W3I_ONE_TAP_SELL_SURFACE_INVALID',
  );
});

'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createW3iAuctionController, loopbackSurface } = require('./w3i-auction-main');

function fixture() {
  const handlers = new Map();
  const opened = [];
  const external = [];
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.events = new Map();
      this.webContents = new EventEmitter();
      this.webContents.id = 41;
      this.webContents.executedScripts = [];
      this.webContents.setWindowOpenHandler = (handler) => { this.windowOpen = handler; };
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
  const controller = createW3iAuctionController({
    BrowserWindow: FakeWindow,
    ipcMain: {
      handle: (name, handler) => handlers.set(name, handler),
      removeHandler: (name) => handlers.delete(name),
    },
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    shell: { openExternal: async (url) => { external.push(url); } },
    internalBrowser: {
      extensionPartition: () => 'persist:w3i-browser',
      getMetaMaskExtensionStatus: async () => ready,
      installMetaMaskExtension: async () => ready,
      enableMetaMaskExtension: async () => ready,
      reloadMetaMaskExtension: async () => ready,
      openMetaMaskInstallPage: async () => {},
      openMetaMaskExtensionPopup: async () => ({ opened: true }),
    },
    getMainWindow: () => undefined,
  });
  return { controller, external, handlers, opened };
}

test('W3I Auction opens only its managed loopback surface in the W3I Browser wallet partition', async () => {
  const item = fixture();
  assert.equal(loopbackSurface('http://127.0.0.1:4830/').port, '4830');
  assert.throws(() => loopbackSurface('https://auction.example/'), /managed loopback/);
  assert.throws(() => loopbackSurface('http://localhost:4830/'), /managed loopback/);

  assert.deepEqual(await item.controller.openSurface({
    appId: 'w3i-auction',
    surface: 'window',
    resolved: { url: 'http://127.0.0.1:4830/', title: 'ignored' },
  }), { open: true });
  const window = item.opened[0];
  assert.equal(window.options.webPreferences.partition, 'persist:w3i-browser');
  assert.equal(window.options.webPreferences.sandbox, true);
  assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.match(window.options.webPreferences.preload, /w3i-auction-preload\.js$/);
  assert.equal(window.url, 'http://127.0.0.1:4830/');
  assert.equal(window.webContents.executedScripts.length, 1);
  assert.match(window.webContents.executedScripts[0], /w3i:wallet-request-pending/);

  assert.deepEqual(await item.handlers.get('w3i-auction-open-metamask')({ sender: window.webContents }), { opened: true });
  await assert.rejects(
    item.handlers.get('w3i-auction-open-metamask')({ sender: { id: 99 } }),
    (error) => error?.code === 'W3I_AUCTION_POPUP_FORBIDDEN',
  );
  assert.deepEqual(window.windowOpen({ url: 'https://explorer.testnet.chain.robinhood.com/address/0x1' }), { action: 'deny' });
  assert.deepEqual(window.windowOpen({ url: 'https://robinhoodchain.blockscout.com/address/0x1' }), { action: 'deny' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(item.external, [
    'https://explorer.testnet.chain.robinhood.com/address/0x1',
    'https://robinhoodchain.blockscout.com/address/0x1',
  ]);
  assert.deepEqual(window.windowOpen({ url: 'https://testnet.sonicscan.org/tx/0x1' }), { action: 'deny' });
  assert.deepEqual(window.windowOpen({ url: 'https://evil.example/' }), { action: 'deny' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(item.external.length, 2, 'retired and arbitrary explorer hosts must remain blocked');
  item.controller.dispose();
  assert.equal(item.handlers.has('w3i-auction-open-metamask'), false);
});

test('W3I Auction refuses another product or Settings surface', async () => {
  const item = fixture();
  await assert.rejects(
    item.controller.openSurface({ appId: 'other', surface: 'window', resolved: { url: 'http://127.0.0.1:4830/' } }),
    (error) => error?.code === 'W3I_AUCTION_SURFACE_INVALID',
  );
  await assert.rejects(
    item.controller.openSurface({ appId: 'w3i-auction', surface: 'settings', resolved: { url: 'http://127.0.0.1:4830/' } }),
    (error) => error?.code === 'W3I_AUCTION_SURFACE_INVALID',
  );
});

'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const {
  WALLET_BACKED_APP_GUARD_SOURCE,
  bindWalletBackedAppWindow,
  installWalletBackedAppMainWorldGuard,
  isWalletRequestPendingMessage,
} = require('./wallet-backed-app-renderer-guard');

test('recognizes only MetaMask duplicate wallet permission alerts', () => {
  assert.equal(isWalletRequestPendingMessage(
    "Request of type 'wallet_requestPermissions' already pending for origin http://127.0.0.1:4830. Please wait.",
  ), true);
  assert.equal(isWalletRequestPendingMessage('User rejected the request.'), false);
  assert.equal(isWalletRequestPendingMessage('wallet_requestPermissions failed.'), false);
});

test('main-world guard suppresses the duplicate alert and preserves every other alert', () => {
  const alerts = [];
  const events = [];
  class FakeCustomEvent {
    constructor(type, init) { this.type = type; this.detail = init?.detail; }
  }
  const targetWindow = {
    alert: (message) => alerts.push(message),
    CustomEvent: FakeCustomEvent,
    dispatchEvent: (event) => { events.push(event); return true; },
  };
  assert.equal(installWalletBackedAppMainWorldGuard(targetWindow), true);
  targetWindow.alert("Request of type 'wallet_requestPermissions' already pending for origin http://127.0.0.1:4830. Please wait.");
  targetWindow.alert('A different app error');
  assert.deepEqual(alerts, ['A different app error']);
  assert.deepEqual(events.map((event) => ({ type: event.type, detail: event.detail })), [{
    type: 'w3i:wallet-request-pending',
    detail: { method: 'wallet_requestPermissions' },
  }]);
  assert.equal(installWalletBackedAppMainWorldGuard(targetWindow), false);
});

test('shared binder installs the guard at dom-ready exactly once', async () => {
  const webContents = new EventEmitter();
  const scripts = [];
  webContents.executeJavaScript = async (source) => { scripts.push(source); };
  const productWindow = new EventEmitter();
  productWindow.webContents = webContents;
  productWindow.isDestroyed = () => false;
  assert.equal(bindWalletBackedAppWindow(productWindow), true);
  assert.equal(bindWalletBackedAppWindow(productWindow), false);
  webContents.emit('dom-ready');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(scripts, [WALLET_BACKED_APP_GUARD_SOURCE]);
  assert.match(scripts[0], /w3i:wallet-request-pending/);
});

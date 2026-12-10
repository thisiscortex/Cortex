// Real Electron HTTP boundary with inert product effects; no user app is installed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, WebContentsView, ipcMain, session } = require('electron');
const { createInternalBrowserController } = require('../electron/internal-browser-main');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-appstore-electron-'));
app.setPath('userData', scratch);
const timeout = setTimeout(() => app.exit(1), 30_000);
let controller;

app.whenReady().then(async () => {
  app.dock?.hide();
  controller = createInternalBrowserController({
    BrowserWindow, WebContentsView, ipcMain, session, getMainWindow: () => null,
    preferredBridgePort: 32841, webConversationToken: 'fixture-host-token', aiTraderToken: 'fixture-product-token',
    getAppStoreLifecycleToken: () => 'fixture-appstore-token',
  });
  let calls = 0;
  controller.setAiTraderNativeHandlers({ appStoreLifecycleFromHost: async (operation) => {
    calls += 1;
    return { installed: false, ...(operation === 'install' ? { cancelled: true } : {}) };
  } });
  const url = await controller.startBridge();
  const request = (headers = {}, body = { action: 'appstore-ai-trader', operation: 'status' }) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  assert.equal((await request()).status, 403);
  assert.equal((await request({ 'X-Cortex-Ai-Trader-Token': 'fixture-product-token' })).status, 403);
  assert.equal((await request({ 'X-Cortex-App-Browser-Token': 'fixture-host-token' })).status, 403);
  assert.equal((await request({ 'X-Cortex-Appstore-Token': 'wrong' })).status, 403);
  assert.equal(calls, 0, 'provider product authority must never become lifecycle authority');
  const host = { 'X-Cortex-Appstore-Token': 'fixture-appstore-token' };
  assert.equal((await request(host, { action: 'appstore-ai-trader', operation: 'repair' })).status, 400);
  assert.equal((await request(host, { action: 'appstore-ai-trader', operation: 'install', confirmed: true })).status, 400);
  assert.equal(calls, 0);
  const status = await request(host);
  assert.equal(status.status, 200); assert.deepEqual(await status.json(), { installed: false });
  const cancelled = await request(host, { action: 'appstore-ai-trader', operation: 'install' });
  assert.deepEqual(await cancelled.json(), { installed: false, cancelled: true });
  assert.equal(calls, 2);
  console.log('App Store lifecycle: real Electron bridge rejects missing/product/foreign authority and preserves exact native status/cancellation.');
}).then(() => finish(0), (error) => { console.error(error); finish(1); });

function finish(code) {
  clearTimeout(timeout);
  controller?.stopBridge();
  app.exit(code);
}

process.on('exit', () => { fs.rmSync(scratch, { recursive: true, force: true }); });

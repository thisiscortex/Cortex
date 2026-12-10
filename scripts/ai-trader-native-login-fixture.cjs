'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { prepareNativeAiTraderUi } = require('../electron/ai-trader-main').__testUtils;

const root = process.env.AI_TRADER_LOGIN_FIXTURE_ROOT;
const runtime = process.env.AI_TRADER_LOGIN_FIXTURE_RUNTIME;
if (!root || !runtime) throw new Error('Native login fixture needs isolated paths.');
app.setPath('userData', path.join(root, 'user-data'));
app.setPath('sessionData', path.join(root, 'session-data'));
const values = {};
ipcMain.handle('ai-trader-ui:legacy-storage', (_event, input) => {
  if (input.operation === 'changes') return [];
  if (input.operation === 'set') { Object.assign(values, input.value); return null; }
  if (input.operation === 'remove') return null;
  const keys = input.value === undefined ? Object.keys(values) : Array.isArray(input.value) ? input.value : [input.value];
  return Object.fromEntries(keys.filter((key) => key in values).map((key) => [key, values[key]]));
});
ipcMain.handle('ai-trader-ui:legacy', () => ({ config: { inferenceSource: 'api_key' } }));
ipcMain.handle('ai-trader-ui:legacy-message', () => ({}));
ipcMain.handle('ai-trader-ui:hyperliquid-status', () => ({ connected: false }));

app.whenReady().then(async () => {
  // Main-process watchdog remains responsive even when a renderer spins in a
  // MutationObserver loop. No test-only observer disconnect hides regressions.
  const watchdog = setTimeout(() => app.exit(1), 10_000);
  const dir = prepareNativeAiTraderUi(root, runtime);
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.resolve(__dirname, '../electron/ai-trader-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
    },
  });
  await window.loadFile(path.join(dir, 'options.html'));
  await new Promise((resolve) => setTimeout(resolve, 700));
  const snapshot = await window.webContents.executeJavaScript(`(() => {
    const exchange = document.querySelector('select[name="Select Exchange"]');
    const key = document.querySelector('input[aria-label="Api key"]');
    const secret = document.querySelector('input[aria-label="Secret key"]');
    const label = (input) => String(input?.labels?.[0]?.textContent || '').replace(/\\s+/g, ' ').trim();
    return { text: document.body.innerText, exchange: label(exchange), key: label(key), secret: label(secret) };
  })()`);
  assert.match(snapshot.text, /Login/);
  assert.doesNotMatch(snapshot.text, /Loading\.\.\./);
  assert.match(snapshot.exchange, /^Exchange/);
  assert.match(snapshot.key, /^Account \/ public address/);
  assert.match(snapshot.secret, /^API wallet private key/);
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify({ ok: true, labels: snapshot }));
  clearTimeout(watchdog);
  app.exit(0);
}).catch((error) => {
  console.error(error.message);
  app.exit(1);
});

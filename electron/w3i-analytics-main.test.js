'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createW3iAnalyticsController, W3I_ANALYTICS_EVENT_CHANNEL } = require('./w3i-analytics-main');

// Files the tests create are always newer than the real test process, so a
// fixture "from an earlier run" needs a process that starts after them.
const FUTURE_PROCESS_START = () => Date.now() + 60_000;

function setup({
  storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-analytics-')),
  isPackaged = false,
  processStartMs,
} = {}) {
  const handlers = new Map();
  const sent = [];
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), removeHandler: (name) => handlers.delete(name) };
  const mainWindow = { isDestroyed: () => false, webContents: { id: 7, send: (channel, payload) => sent.push({ channel, payload }) } };
  const controller = createW3iAnalyticsController({
    ipcMain,
    getMainWindow: () => mainWindow,
    storageDir,
    app: { isPackaged },
    ...(processStartMs === undefined ? {} : { processStartMs }),
  });
  const launch = () => handlers.get('w3i-analytics-launch')({ sender: { id: 7 } });
  return { storageDir, handlers, sent, controller, launch };
}

test('a fresh install reports first launch and session start exactly once per process', () => {
  const { storageDir, controller, launch } = setup();
  controller.start();
  assert.deepEqual(launch(), { firstLaunch: true, sessionStart: true, buildChannel: 'dev', pending: [] });
  // A renderer reload or StrictMode re-run must not count another session.
  assert.deepEqual(launch(), { firstLaunch: false, sessionStart: false, buildChannel: 'dev', pending: [] });
  const saved = JSON.parse(fs.readFileSync(path.join(storageDir, 'analytics-install.json'), 'utf8'));
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.priorRun, false);
  controller.dispose();

  // The next app launch is a session, not a first launch.
  const next = setup({ storageDir });
  next.controller.start();
  assert.deepEqual(next.launch(), { firstLaunch: false, sessionStart: true, buildChannel: 'dev', pending: [] });
});

test('an install that ran before analytics shipped is not a first launch', () => {
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-analytics-'));
  fs.mkdirSync(path.join(storageDir, 'Local Storage'));
  const { controller, launch } = setup({ storageDir, processStartMs: FUTURE_PROCESS_START() });
  controller.start();
  assert.deepEqual(launch(), { firstLaunch: false, sessionStart: true, buildChannel: 'dev', pending: [] });
});

test('Chromium state created during this launch does not hide a first launch', () => {
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-analytics-'));
  // The process "started" a minute ago; Chromium wrote these just now.
  const { controller, launch } = setup({ storageDir, processStartMs: Date.now() - 60_000 });
  fs.mkdirSync(path.join(storageDir, 'Local Storage'));
  fs.writeFileSync(path.join(storageDir, 'Preferences'), '{}');
  controller.start();
  assert.equal(launch().firstLaunch, true);
});

test('build channel separates a packaged app from a source checkout', () => {
  const packaged = setup({ isPackaged: true });
  packaged.controller.start();
  assert.equal(packaged.launch().buildChannel, 'packaged');
  const dev = setup();
  dev.controller.start();
  assert.equal(dev.launch().buildChannel, 'dev');
});

test('relayed events queue until the renderer is ready, then send directly', () => {
  const { controller, launch, sent } = setup();
  controller.start();
  controller.track('referral_dashboard_open', { window_state: 'new' });
  controller.track('not_a_relayed_event');
  assert.equal(sent.length, 0);
  assert.deepEqual(launch().pending, [{ name: 'referral_dashboard_open', params: { window_state: 'new' } }]);
  controller.track('wallet_configured');
  assert.deepEqual(sent, [{ channel: W3I_ANALYTICS_EVENT_CHANNEL, payload: { name: 'wallet_configured', params: {} } }]);
});

test('launch state is only served to the workspace window', () => {
  const { handlers, controller } = setup();
  assert.throws(() => handlers.get('w3i-analytics-launch')({ sender: { id: 99 } }), /workspace window/);
  controller.dispose();
  assert.equal(handlers.size, 0);
});

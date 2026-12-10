'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { createChatPopupController } = require('./chat-popup-main');

const APP_URL = 'http://localhost:3100/';
const TARGET_A = { provider: 'codex', slug: 'project-a', sessionId: 'session-a' };
const TARGET_B = { provider: 'claude', slug: 'project-b', sessionId: 'session-b' };

function fakeElectron() {
  const handlers = new Map();
  const windows = [];
  const external = [];
  let clipboardText = '';
  class FakeWebContents extends EventEmitter {
    constructor(id) { super(); this.id = id; this.mainFrame = {}; this.windowOpenHandler = null; }
    setWindowOpenHandler(handler) { this.windowOpenHandler = handler; }
    send(channel, payload) { this.emit(channel, payload); }
  }
  class FakeBrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.visible = false;
      this.minimized = false;
      this.focused = false;
      this.webContents = new FakeWebContents(windows.length + 10);
      windows.push(this);
    }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    isMinimized() { return this.minimized; }
    isFocused() { return this.focused; }
    restore() { this.minimized = false; }
    show() { this.visible = true; }
    focus() { this.focused = true; }
    close() { this.destroy(); }
    destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('closed'); } }
    async loadURL(url) { this.loadedUrl = url; }
  }
  const mainWindow = { isDestroyed: () => false, webContents: new FakeWebContents(1) };
  return {
    BrowserWindow: FakeBrowserWindow,
    ipcMain: { handle(channel, handler) { handlers.set(channel, handler); }, removeHandler(channel) { handlers.delete(channel); } },
    shell: { openExternal(url) { external.push(url); } },
    clipboard: { readText: () => clipboardText, writeText: (text) => { clipboardText = text; } },
    mainWindow,
    handlers,
    windows,
    external,
  };
}

test('quota Continue binds the popup source, waits for workspace acknowledgement and closes only on success', async () => {
  const electron = fakeElectron();
  const controller = createChatPopupController({ BrowserWindow: electron.BrowserWindow, ipcMain: electron.ipcMain,
    clipboard: electron.clipboard, shell: electron.shell, getMainWindow: () => electron.mainWindow, getAppUrl: () => APP_URL });
  const requests = [];
  electron.mainWindow.webContents.on('chat-popup:continue-requested', (request) => requests.push(request));
  try {
    await electron.handlers.get('chat-popup:open')(sender(electron.mainWindow.webContents), TARGET_A);
    const popup = electron.windows[0], event = sender(popup.webContents), main = sender(electron.mainWindow.webContents);
    await electron.handlers.get('chat-popup:ready')(event, TARGET_A);
    const request = electron.handlers.get('chat-popup:continue'), active = electron.handlers.get('chat-popup:continue-active'), result = electron.handlers.get('chat-popup:continue-result');
    assert.throws(() => request(sender({ id: 99, mainFrame: {} }), 'claude', 'Parent'), { code: 'CHAT_POPUP_FORBIDDEN' });
    assert.throws(() => request(sender(popup.webContents, false), 'claude', 'Parent'), { code: 'CHAT_POPUP_FORBIDDEN' });
    assert.equal(request(event, 'unsupported', 'Parent').ok, false);
    assert.equal(request(event, 'codex', 'Parent').ok, false);
    const pending = request(event, 'claude', 'Parent');
    assert.equal(request(event, 'claude', 'Parent'), pending, 'Double clicks share one pending request');
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].source, { ...TARGET_A, title: 'Parent' });
    assert.equal(requests[0].targetProvider, 'claude');
    assert.equal(active(main, requests[0].requestId), true);
    assert.throws(() => result(event, requests[0].requestId, { ok: true }), { code: 'CHAT_POPUP_FORBIDDEN' });
    assert.equal(popup.isDestroyed(), false, 'Source window remains until preparation is acknowledged');
    result(main, requests[0].requestId, { ok: false, code: 'switchTargetUnavailable' });
    assert.deepEqual(await pending, { ok: false, code: 'switchTargetUnavailable' }); assert.equal(popup.isDestroyed(), false);
    const next = request(event, 'claude', 'Parent');
    result(main, requests[1].requestId, { ok: true });
    assert.deepEqual(await next, { ok: true });
    await new Promise((resolve) => setImmediate(resolve)); assert.equal(popup.isDestroyed(), true);
    assert.equal(active(main, requests[1].requestId), false);
    assert.equal(result(main, requests[1].requestId, { ok: true }), false, 'Late acknowledgements cannot replay the switch');
    await electron.handlers.get('chat-popup:open')(main, TARGET_B);
    const another = electron.windows[1]; await electron.handlers.get('chat-popup:ready')(sender(another.webContents), TARGET_B);
    const closed = request(sender(another.webContents), 'codex', 'Other'); another.close();
    assert.equal((await closed).ok, false); assert.equal(active(main, requests[2].requestId), false);
  } finally { controller.dispose(); }
});

function sender(webContents, topFrame = true) {
  return { sender: webContents, senderFrame: topFrame ? webContents.mainFrame : {} };
}

test('popup controller binds sender/identity and reuses exactly one window per session', async () => {
  const electron = fakeElectron();
  const controller = createChatPopupController({
    BrowserWindow: electron.BrowserWindow,
    clipboard: electron.clipboard,
    ipcMain: electron.ipcMain,
    shell: electron.shell,
    getMainWindow: () => electron.mainWindow,
    getAppUrl: () => APP_URL,
  });
  try {
    const open = electron.handlers.get('chat-popup:open');
    const ready = electron.handlers.get('chat-popup:ready');
    const close = electron.handlers.get('chat-popup:close');
    const attention = electron.handlers.get('chat-popup:attention');
    await assert.rejects(() => open(sender({ id: 99, mainFrame: {} }), TARGET_A), { code: 'CHAT_POPUP_FORBIDDEN' });
    const first = await open(sender(electron.mainWindow.webContents), TARGET_A);
    assert.deepEqual(first, { open: true, target: TARGET_A });
    assert.equal(electron.windows.length, 1);
    const firstWindow = electron.windows[0];
    assert.equal(firstWindow.options.show, false);
    assert.equal(firstWindow.options.frame, undefined);
    assert.equal(firstWindow.options.webPreferences.contextIsolation, true);
    assert.equal(firstWindow.options.webPreferences.nodeIntegration, false);
    assert.equal(firstWindow.options.webPreferences.sandbox, true);
    assert.throws(() => ready(sender(firstWindow.webContents), TARGET_B), { code: 'CHAT_POPUP_FORBIDDEN' });
    await ready(sender(firstWindow.webContents), TARGET_A);
    const popupEvent = sender(firstWindow.webContents);
    assert.equal(electron.handlers.get('chat-popup:clipboard-write')(popupEvent, '/tmp/readme.md'), true);
    assert.equal(electron.handlers.get('chat-popup:clipboard-read')(popupEvent), '/tmp/readme.md');
    assert.throws(() => electron.handlers.get('chat-popup:clipboard-write')(sender(electron.mainWindow.webContents), 'blocked'), { code: 'CHAT_POPUP_FORBIDDEN' });
    assert.throws(() => electron.handlers.get('chat-popup:clipboard-read')(sender(firstWindow.webContents, false)), { code: 'CHAT_POPUP_FORBIDDEN' });
    assert.equal(controller.isPopupSender(sender(firstWindow.webContents)), true);
    assert.equal(controller.isPopupSender(sender(electron.mainWindow.webContents)), false);
    assert.equal(controller.isPopupSender({ ...sender(firstWindow.webContents), senderFrame: {} }), false);
    assert.equal(firstWindow.visible, true);
    await attention(sender(firstWindow.webContents), 'approval');
    assert.deepEqual(controller.focusedAttention(), { chatFocused: true, surface: 'popup', activation: { type: 'durable', ...TARGET_A }, pendingKind: 'approval' });
    assert.throws(() => attention(sender(electron.mainWindow.webContents), 'approval'), { code: 'CHAT_POPUP_FORBIDDEN' });
    await open(sender(electron.mainWindow.webContents), TARGET_A);
    assert.equal(electron.windows.length, 1, 'same target focuses instead of duplicating');
    await open(sender(electron.mainWindow.webContents), TARGET_B);
    assert.equal(electron.windows.length, 2, 'different target gets its own regular window');
    assert.equal(controller.count(), 2);
    const navigation = { prevented: false, preventDefault() { this.prevented = true; } };
    firstWindow.webContents.emit('will-navigate', navigation, 'https://example.com');
    assert.equal(navigation.prevented, true);
    assert.deepEqual(electron.external, ['https://example.com']);
    await close(sender(firstWindow.webContents));
    assert.equal(controller.isPopupSender(sender(firstWindow.webContents)), false);
    assert.equal(controller.count(), 1);
    await open(sender(electron.mainWindow.webContents), TARGET_A);
    assert.equal(electron.windows.length, 3, 'closed target can be reopened without affecting the other popup');
  } finally {
    controller.dispose();
  }
});

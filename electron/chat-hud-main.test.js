'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const { createChatHudController } = require('./chat-hud-main');
const { createAttachedViewCoordinator } = require('./attached-view-coordinator');

const APP_URL = 'http://localhost:3100/';
const IDENTITY = { provider: 'codex', slug: 'proj', sessionId: 'sess-1' };

function fakeElectron() {
  const handlers = new Map();
  const externalUrls = [];
  const instances = [];

  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      this.id = instances.length + 10;
      this.windowOpenHandler = null;
      this.sentMessages = [];
    }
    setWindowOpenHandler(handler) { this.windowOpenHandler = handler; }
    send(channel, payload) { this.sentMessages.push([channel, payload]); }
  }

  class FakeBrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new FakeWebContents();
      this.destroyed = false;
      this.minimized = false;
      this.visible = false;
      this.focused = false;
      this.ignoreMouse = null;
      this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height };
      this.loadedUrl = null;
      this.alwaysOnTopLevel = null;
      instances.push(this);
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.minimized; }
    isVisible() { return this.visible; }
    restore() { this.minimized = false; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() { this.focused = true; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    setIgnoreMouseEvents(ignore, opts) { this.ignoreMouse = { ignore, opts }; }
    setAlwaysOnTop(flag, level) { this.alwaysOnTopLevel = level || flag; }
    setVisibleOnAllWorkspaces(visible, options) { this.visibleOnAllWorkspaces = { visible, options }; }
    getBounds() { return this.bounds; }
    setBounds(next) { this.bounds = { ...this.bounds, ...next }; }
    async loadURL(url) { this.loadedUrl = url; }
  }

  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
  };
  const shell = { async openExternal(url) { externalUrls.push(url); } };
  const mainWindowWebContents = { id: 1, sentMessages: [], send(channel, payload) { this.sentMessages.push([channel, payload]); } };
  const mainWindow = {
    destroyed: false,
    visible: true,
    isDestroyed: () => mainWindow.destroyed,
    isVisible: () => mainWindow.visible,
    show() { mainWindow.visible = true; },
    hide() { mainWindow.visible = false; },
    webContents: mainWindowWebContents,
  };
  const screen = {
    getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }],
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  };

  // Models the real macOS Dock closely enough for pinDockVisible's guard: the
  // tile starts present, `isVisible()` reports the current state, and `show()`
  // puts it back. `show()` is not free — on a packaged build it re-renders the
  // tile from the runtime icon, which is why the controller must only call it
  // when the tile is genuinely gone.
  const app = {
    dock: {
      visible: true,
      showCalls: 0,
      isVisible() { return this.visible; },
      show() { this.showCalls += 1; this.visible = true; },
    },
  };

  return { FakeBrowserWindow, ipcMain, shell, mainWindow, screen, handlers, externalUrls, instances, app };
}

function makeController(overrides = {}) {
  const electron = fakeElectron();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-chat-hud-'));
  const coordinator = createAttachedViewCoordinator();
  const controller = createChatHudController({
    BrowserWindow: electron.FakeBrowserWindow,
    ipcMain: electron.ipcMain,
    screen: electron.screen,
    shell: electron.shell,
    app: electron.app,
    getAppUrl: () => APP_URL,
    getMainWindow: () => electron.mainWindow,
    attachedViewCoordinator: coordinator,
    userDataDir,
    isFlagEnabled: () => true,
    ...overrides,
  });
  return { electron, controller, userDataDir, coordinator };
}

function cleanup(ctx) {
  ctx.controller.dispose();
  fs.rmSync(ctx.userDataDir, { recursive: true, force: true });
}

test('open requires the main window as sender', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await assert.rejects(
      () => open({ sender: { id: 99 }, senderFrame: undefined }, IDENTITY),
      { code: 'CHAT_HUD_UI_FORBIDDEN' },
    );
  } finally {
    cleanup(ctx);
  }
});

test('open creates the window with exact security/options and same-origin URL', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const result = await open({ sender: { id: 1 }, senderFrame: undefined }, IDENTITY);
    assert.equal(result.open, true);
    assert.equal(ctx.electron.instances.length, 1);
    const win = ctx.electron.instances[0];
    assert.equal(win.options.frame, false);
    assert.equal(win.options.transparent, true);
    assert.equal(win.options.alwaysOnTop, true);
    assert.equal(win.options.minimizable, false);
    assert.equal(win.options.maximizable, false);
    assert.equal(win.options.fullscreenable, false);
    assert.equal(win.options.hasShadow, false);
    assert.equal(win.options.webPreferences.contextIsolation, true);
    assert.equal(win.options.webPreferences.nodeIntegration, false);
    assert.equal(win.options.webPreferences.sandbox, true);
    assert.ok(win.loadedUrl.startsWith(APP_URL));
    assert.ok(win.loadedUrl.includes('cortexWindow=chat-hud'));
  } finally {
    cleanup(ctx);
  }
});

test('open creates a provider-only draft HUD and adopts its durable session in place', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const retarget = ctx.electron.handlers.get('chat-hud:retarget');
    const draft = { provider: 'codex', draft: true };
    const result = await open({ sender: { id: 1 }, senderFrame: undefined }, draft);
    assert.deepEqual(result.target, draft);
    const win = ctx.electron.instances[0];
    assert.ok(win.loadedUrl.includes('draft=1'));
    assert.equal(new URL(win.loadedUrl).searchParams.get('sessionId'), null);

    const durable = { provider: 'codex', slug: 'new-project', sessionId: 'new-session' };
    const adopted = await retarget({ sender: { id: win.webContents.id } }, durable);
    assert.deepEqual(adopted.target, durable);
    assert.equal(ctx.electron.instances.length, 1);
    assert.ok(win.webContents.sentMessages.some(([channel, payload]) => channel === 'chat-hud:goto' && payload.sessionId === 'new-session'));
  } finally {
    cleanup(ctx);
  }
});

test('HUD sender can move the native window by a bounded screen delta', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const moveBy = ctx.electron.handlers.get('chat-hud:move-by');
    await open({ sender: { id: 1 }, senderFrame: undefined }, IDENTITY);
    const win = ctx.electron.instances[0];
    const before = win.getBounds();

    await moveBy({ sender: { id: win.webContents.id }, senderFrame: undefined }, { x: 37.4, y: -18.6 });

    assert.deepEqual(win.getBounds(), { ...before, x: before.x + 37, y: before.y - 19 });
  } finally {
    cleanup(ctx);
  }
});

test('singleton: a second open focuses/retargets instead of creating a new window', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 } }, IDENTITY);
    await open({ sender: { id: 1 } }, { provider: 'codex', slug: 'proj', sessionId: 'sess-2' });
    assert.equal(ctx.electron.instances.length, 1, 'same-provider retarget must reuse the window');
    const win = ctx.electron.instances[0];
    assert.ok(win.webContents.sentMessages.some(([channel]) => channel === 'chat-hud:goto'));
  } finally {
    cleanup(ctx);
  }
});

test('retargeting to a different provider reloads the HUD URL', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    const firstUrl = win.loadedUrl;
    await open({ sender: { id: 1 } }, { provider: 'claude', slug: 'proj', sessionId: 'sess-3' });
    assert.equal(ctx.electron.instances.length, 1);
    assert.notEqual(win.loadedUrl, firstUrl);
    assert.ok(win.loadedUrl.includes('provider=claude'));
  } finally {
    cleanup(ctx);
  }
});

test('retarget requires the HUD window as sender, not the main window', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const retarget = ctx.electron.handlers.get('chat-hud:retarget');
    await open({ sender: { id: 1 } }, IDENTITY);
    await assert.rejects(
      () => retarget({ sender: { id: 1 } }, { provider: 'claude', slug: 'proj', sessionId: 'sess-4' }), // id 1 is the main window's sender
      { code: 'CHAT_HUD_UI_FORBIDDEN' },
    );
  } finally {
    cleanup(ctx);
  }
});

test('retarget lets the HUD switch its own session, same as an open() call', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const retarget = ctx.electron.handlers.get('chat-hud:retarget');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    const result = await retarget({ sender: { id: win.webContents.id } }, { provider: 'claude', slug: 'proj', sessionId: 'sess-4' });
    assert.equal(ctx.electron.instances.length, 1, 'retarget must reuse the existing window');
    assert.equal(result.target.provider, 'claude');
    assert.ok(win.loadedUrl.includes('provider=claude'));
  } finally {
    cleanup(ctx);
  }
});

test('hiding main hides every attached view via the coordinator, and exit restores them', async () => {
  const ctx = makeController();
  const events = [];
  ctx.coordinator.register('fake-owner', {
    hide: () => events.push('hide'),
    restore: () => events.push('restore'),
  });
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const close = ctx.electron.handlers.get('chat-hud:close');
    await open({ sender: { id: 1 } }, IDENTITY);
    assert.equal(ctx.electron.mainWindow.isVisible(), false);
    assert.deepEqual(events, ['hide']);
    const win = ctx.electron.instances[0];
    await close({ sender: { id: 1 }, senderFrame: undefined });
    assert.equal(ctx.electron.mainWindow.isVisible(), true);
    assert.deepEqual(events, ['hide', 'restore']);
  } finally {
    cleanup(ctx);
  }
});

test('onChanged still reports the closed session identity, not null, so the main window can reconcile onto it', async () => {
  // Regression: destroyHudWindow() clears currentTarget before the close
  // path used to call notifyChanged(), so any onChanged listener trying to
  // reconcile the main window onto "whichever session the HUD just showed"
  // always saw target: null right when it mattered most. Found via real
  // Electron testing, not inferred.
  const seen = [];
  const ctx = makeController({ onChanged: (status) => seen.push(status) });
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const close = ctx.electron.handlers.get('chat-hud:close');
    await open({ sender: { id: 1 } }, IDENTITY);
    await close({ sender: { id: 1 } });
    const closeEvent = seen.find((s) => s.open === false);
    assert.ok(closeEvent, 'expected an onChanged callback reporting the HUD closed');
    assert.deepEqual(closeEvent.target, IDENTITY);
  } finally {
    cleanup(ctx);
  }
});

test('ordinary close restores once; a second close is a harmless no-op', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const close = ctx.electron.handlers.get('chat-hud:close');
    await open({ sender: { id: 1 } }, IDENTITY);
    await close({ sender: { id: 1 } });
    assert.equal(ctx.electron.mainWindow.isVisible(), true);
    await close({ sender: { id: 1 } });
    assert.equal(ctx.electron.mainWindow.isVisible(), true, 'a second close must not throw or double-restore');
  } finally {
    cleanup(ctx);
  }
});

test('quit-time dispose never restores the main window', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 } }, IDENTITY);
    assert.equal(ctx.electron.mainWindow.isVisible(), false);
    ctx.controller.dispose({ isQuit: true });
    assert.equal(ctx.electron.mainWindow.isVisible(), false, 'quit must not restore main');
  } finally {
    ctx.controller.dispose();
    fs.rmSync(ctx.userDataDir, { recursive: true, force: true });
  }
});

test('HUD-only mutation is rejected from a non-HUD sender', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const ready = ctx.electron.handlers.get('chat-hud:ready');
    await open({ sender: { id: 1 } }, IDENTITY);
    await assert.rejects(
      () => ready({ sender: { id: 1 } }, IDENTITY), // id 1 is the *main* window's sender, not the HUD's
      { code: 'CHAT_HUD_UI_FORBIDDEN' },
    );
  } finally {
    cleanup(ctx);
  }
});

test('same-origin navigation is allowed; foreign navigation is denied and externalized', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    const allowed = { prevented: false, preventDefault() { this.prevented = true; } };
    win.webContents.emit('will-navigate', allowed, `${APP_URL}?cortexWindow=chat-hud`);
    assert.equal(allowed.prevented, false);

    const denied = { prevented: false, preventDefault() { this.prevented = true; } };
    win.webContents.emit('will-navigate', denied, 'https://evil.example.com/');
    assert.equal(denied.prevented, true);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(ctx.electron.externalUrls, ['https://evil.example.com/']);
  } finally {
    cleanup(ctx);
  }
});

test('geometry is persisted debounced and recovered on next open', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    win.bounds = { x: 200, y: 300, width: 620, height: 320 };
    win.emit('move');
    t.mock.timers.tick(300);
    const written = JSON.parse(fs.readFileSync(path.join(ctx.userDataDir, 'chat-hud-state.json'), 'utf8'));
    assert.deepEqual(written, { x: 200, y: 300, width: 620, height: 320 });
  } finally {
    t.mock.timers.reset();
    cleanup(ctx);
  }
});

test('saved geometry off every display is rejected and a centered default is used instead', async () => {
  const ctx = makeController();
  fs.writeFileSync(path.join(ctx.userDataDir, 'chat-hud-state.json'), JSON.stringify({ x: -99999, y: -99999, width: 620, height: 320 }));
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    assert.notEqual(win.bounds.x, -99999);
  } finally {
    cleanup(ctx);
  }
});

test('ready timeout restores main if the renderer never signals ready', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 } }, IDENTITY);
    assert.equal(ctx.electron.mainWindow.isVisible(), false);
    t.mock.timers.tick(9000);
    assert.equal(ctx.electron.mainWindow.isVisible(), true, 'a HUD that never becomes visible must not strand the main window hidden');
  } finally {
    t.mock.timers.reset();
    cleanup(ctx);
  }
});

test('prepareCapture hides the HUD only while visible, and restoreCapture always brings it back', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const ready = ctx.electron.handlers.get('chat-hud:ready');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    await ready({ sender: { id: win.webContents.id } }, IDENTITY);
    assert.equal(win.isVisible(), true);

    const prepared = await ctx.controller.prepareCapture();
    assert.deepEqual(prepared, { hidden: true });
    assert.equal(win.isVisible(), false, 'a screenshot taken now must not include the HUD');

    const restored = await ctx.controller.restoreCapture();
    assert.deepEqual(restored, { restored: true });
    assert.equal(win.isVisible(), true, 'the HUD must never stay hidden after the capture settles');
  } finally {
    cleanup(ctx);
  }
});

test('prepareCapture is a no-op when the HUD is not visible, and restoreCapture matches', async () => {
  const ctx = makeController();
  try {
    const prepared = await ctx.controller.prepareCapture();
    assert.deepEqual(prepared, { hidden: false });
    const restored = await ctx.controller.restoreCapture();
    assert.deepEqual(restored, { restored: false });
  } finally {
    cleanup(ctx);
  }
});

test('click arbitration passes through a point outside the HUD', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const ready = ctx.electron.handlers.get('chat-hud:ready');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    await ready({ sender: { id: win.webContents.id } }, IDENTITY);

    const decision = await ctx.controller.beginClickArbitration({ x: 10, y: 10 });
    assert.deepEqual(decision, { action: 'pass' });
  } finally {
    cleanup(ctx);
  }
});

test('click arbitration moves the HUD clear of a covered point and restores it afterward', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const ready = ctx.electron.handlers.get('chat-hud:ready');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    await ready({ sender: { id: win.webContents.id } }, IDENTITY);
    const original = { ...win.bounds };
    const pointInsideHud = { x: original.x + 5, y: original.y + 5 };

    const decision = await ctx.controller.beginClickArbitration(pointInsideHud);
    assert.equal(decision.action, 'moved');
    assert.notDeepEqual(win.bounds, original, 'the HUD must actually move before the caller clicks');

    await ctx.controller.endClickArbitration();
    assert.deepEqual(win.bounds, original, 'the HUD must return to its original position after the click');
  } finally {
    cleanup(ctx);
  }
});

test('click arbitration fails loudly when the HUD cannot be moved clear of the point', async () => {
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const ready = ctx.electron.handlers.get('chat-hud:ready');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];
    await ready({ sender: { id: win.webContents.id } }, IDENTITY);
    win.bounds = { x: 0, y: 0, width: 1920, height: 1080 }; // as large as the display

    const decision = await ctx.controller.beginClickArbitration({ x: 500, y: 500 });
    assert.deepEqual(decision, { action: 'fail', reason: 'chat_hud_collision_unclearable' }, 'must never click blind when it cannot be moved clear');
  } finally {
    cleanup(ctx);
  }
});

test('endClickArbitration is a harmless no-op when nothing was moved', async () => {
  const ctx = makeController();
  try {
    await ctx.controller.endClickArbitration();
  } finally {
    cleanup(ctx);
  }
});

test('action-macro HUD visibility is untouched by this controller', async () => {
  // The chat-hud controller must not reference or mutate any macro-hud state;
  // this is a structural assertion that its public surface stays scoped to
  // its own `chat-hud:*` IPC namespace.
  const ctx = makeController();
  try {
    const channels = [...ctx.electron.handlers.keys()];
    assert.ok(channels.every((c) => c.startsWith('chat-hud:')));
  } finally {
    cleanup(ctx);
  }
});

test('the HUD leaves the Dock tile completely alone (darwin only)', async () => {
  if (process.platform !== 'darwin') return;
  const ctx = makeController();
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const ready = ctx.electron.handlers.get('chat-hud:ready');
    const close = ctx.electron.handlers.get('chat-hud:close');

    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];

    // The whole reason the Dock tile used to vanish the moment the HUD opened.
    // Electron's setVisibleOnAllWorkspaces transforms the process type to
    // UIElementApplication unless told to skip it — i.e. it asks macOS to drop
    // the Dock tile — and it does so on this call, before the main window is
    // even hidden. Measured against a real Electron build: with the default,
    // app.dock.isVisible() goes false here; with the skip, it stays true
    // through the entire open/hide/close cycle.
    assert.deepEqual(
      win.visibleOnAllWorkspaces,
      { visible: true, options: { visibleOnFullScreen: true, skipTransformProcessType: true } },
      'the HUD must never let setVisibleOnAllWorkspaces transform the process type',
    );

    await ready({ sender: { id: win.webContents.id } }, IDENTITY);
    await close({ sender: { id: win.webContents.id } });

    // With the transform skipped there is nothing to repair, and repairing it
    // anyway is harmful: every app.dock.show() makes AppKit re-create the tile,
    // which is what rendered it a few pixels wide. The controller must not
    // touch the Dock at any point in the cycle.
    assert.equal(ctx.electron.app.dock.showCalls, 0, 'the HUD must never call app.dock.show()');
  } finally {
    cleanup(ctx);
  }
});

test('reveal-setup delegates to the injected permission requester, not a hard-coded URL', async () => {
  const calls = [];
  const ctx = makeController({
    requestPermission: async (target, openExternal) => {
      calls.push(target);
      await openExternal('probe://noop');
      return true;
    },
  });
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const revealSetup = ctx.electron.handlers.get('chat-hud:reveal-setup');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];

    const result = await revealSetup({ sender: { id: win.webContents.id } }, 'screen-recording');

    assert.equal(result, true);
    assert.deepEqual(calls, ['screen-recording']);
    assert.ok(ctx.electron.externalUrls.includes('probe://noop'));
  } finally {
    cleanup(ctx);
  }
});

test('reveal-setup rejects an unrecognized target without calling the requester', async () => {
  let called = false;
  const ctx = makeController({ requestPermission: async () => { called = true; return true; } });
  try {
    const open = ctx.electron.handlers.get('chat-hud:open');
    const revealSetup = ctx.electron.handlers.get('chat-hud:reveal-setup');
    await open({ sender: { id: 1 } }, IDENTITY);
    const win = ctx.electron.instances[0];

    const result = await revealSetup({ sender: { id: win.webContents.id } }, 'not-a-real-target');

    assert.equal(result, false);
    assert.equal(called, false);
  } finally {
    cleanup(ctx);
  }
});

test('getWebContents exposes the live HUD renderer for the media permission policy, null otherwise', async () => {
  const ctx = makeController();
  try {
    assert.equal(ctx.controller.getWebContents(), null);
    const open = ctx.electron.handlers.get('chat-hud:open');
    await open({ sender: { id: 1 }, senderFrame: undefined }, IDENTITY);
    const win = ctx.electron.instances[0];
    assert.equal(ctx.controller.getWebContents(), win.webContents);
    assert.equal(ctx.controller.ownsWebContents(win.webContents), true);
  } finally {
    cleanup(ctx);
  }
});

test('toggleJarvis opens the Jarvis HUD over the workspace as it is, then closes it', async () => {
  const ctx = makeController();
  try {
    ctx.electron.mainWindow.visible = true;
    const status = await ctx.controller.toggleJarvis();
    assert.equal(status.open, true);
    assert.deepEqual(status.target, { jarvis: true });
    assert.ok(ctx.electron.instances[0].loadedUrl.includes('mode=jarvis'));
    assert.equal(ctx.electron.mainWindow.visible, true); // nothing is hidden: Jarvis is about what is on screen
    await ctx.controller.toggleJarvis();
    assert.equal(ctx.controller.status().open, false);
    assert.equal(ctx.electron.mainWindow.visible, true);
    assert.equal((await ctx.controller.toggleJarvis()).open, true);
  } finally {
    cleanup(ctx);
  }
});

test('closing the Jarvis HUD can open its conversation in the workspace, and nothing else', async () => {
  const ctx = makeController();
  try {
    ctx.electron.mainWindow.visible = true;
    await ctx.controller.toggleJarvis();
    const hud = ctx.electron.instances[0];
    const close = ctx.electron.handlers.get('chat-hud:close');
    const id = '6b29e0b6-7698-83ec-ab6f-61bfabdc470f';
    await close({ sender: hud.webContents, senderFrame: undefined }, { openConversation: { id, title: 'Shared chat' } });
    assert.deepEqual(ctx.electron.mainWindow.webContents.sentMessages.filter(([channel]) => channel === 'chat-hud:open-conversation'), [['chat-hud:open-conversation', { source: 'chatgpt', id, title: 'Shared chat' }]]);
    // A malformed id is dropped, and the workspace may not ask for this on the HUD's behalf.
    await ctx.controller.toggleJarvis();
    await close({ sender: ctx.electron.instances[1].webContents, senderFrame: undefined }, { openConversation: { id: '../../etc', title: 'x' } });
    await ctx.controller.toggleJarvis();
    await close({ sender: { id: 1 }, senderFrame: undefined }, { openConversation: { id, title: 'x' } });
    assert.equal(ctx.electron.mainWindow.webContents.sentMessages.filter(([channel]) => channel === 'chat-hud:open-conversation').length, 1);
  } finally {
    cleanup(ctx);
  }
});

test('the Jarvis HUD opens on the screen being used, not where it was last left', async () => {
  const ctx = makeController();
  try {
    // Saved on a second screen, while the cursor is on the first.
    ctx.electron.screen.getAllDisplays = () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }, { bounds: { x: -1152, y: 0, width: 1152, height: 2048 } }];
    fs.writeFileSync(path.join(ctx.userDataDir, 'jarvis-hud-state.json'), JSON.stringify({ x: -900, y: 500, width: 460, height: 216 }));
    await ctx.controller.toggleJarvis();
    const { x } = ctx.electron.instances[0].options;
    assert.ok(x >= 0 && x < 1920, `opened at x=${x}`);
  } finally {
    cleanup(ctx);
  }
});

test('closing Jarvis with the shortcut also opens its conversation', async () => {
  const id = '6b29e0b6-7698-83ec-ab6f-61bfabdc470f';
  const ctx = makeController({ getJarvisConversation: async () => ({ id, title: 'Shared chat' }) });
  try {
    ctx.electron.mainWindow.visible = true;
    await ctx.controller.toggleJarvis();
    await ctx.controller.toggleJarvis();
    assert.deepEqual(ctx.electron.mainWindow.webContents.sentMessages.filter(([channel]) => channel === 'chat-hud:open-conversation'), [['chat-hud:open-conversation', { source: 'chatgpt', id, title: 'Shared chat' }]]);
  } finally {
    cleanup(ctx);
  }
});

test('Jarvis opened from a chat by voice sends that chat the transcript instead', async () => {
  const id = '6b29e0b6-7698-83ec-ab6f-61bfabdc470f';
  const messages = [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'hi' }, { role: 'system', text: 'no' }];
  const returnTo = { provider: 'codex', slug: '-tmp-project', sessionId: '0199b0e6-1111-7222-8333-444455556666', title: 'Work' };
  const ctx = makeController({ getJarvisConversation: async () => ({ id, title: 'Shared chat', messages }) });
  try {
    ctx.electron.mainWindow.visible = true;
    const open = ctx.electron.handlers.get('chat-hud:open-jarvis-live');
    await assert.rejects(async () => open({ sender: { id: 99 }, senderFrame: undefined }, returnTo));
    await open({ sender: { id: 1 }, senderFrame: undefined }, returnTo);
    await ctx.controller.toggleJarvis();
    const sent = () => ctx.electron.mainWindow.webContents.sentMessages.filter(([channel]) => channel.startsWith('chat-hud:'));
    assert.deepEqual(sent().filter(([channel]) => channel === 'chat-hud:jarvis-transcript'), [['chat-hud:jarvis-transcript', {
      returnTo, conversation: { source: 'chatgpt', id, title: 'Shared chat' }, messages: messages.slice(0, 2), actions: [],
    }]]);
    // The next HUD was opened by the shortcut, so it goes to ChatGPT's conversation as before.
    await ctx.controller.toggleJarvis();
    await ctx.controller.toggleJarvis();
    assert.equal(sent().filter(([channel]) => channel === 'chat-hud:jarvis-transcript').length, 1);
    assert.equal(sent().filter(([channel]) => channel === 'chat-hud:open-conversation').length, 1);
  } finally {
    cleanup(ctx);
  }
});

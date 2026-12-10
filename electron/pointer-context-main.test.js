'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createPointerContextController } = require('./pointer-context-main');

const APP_URL = 'http://localhost:3100';
const TARGET = { windowId: 77, pid: 900, ownerName: 'Cortex Dev', title: 'Cortex', bounds: { x: 100, y: 100, width: 800, height: 600 } };
const BUTTON = { role: 'AXButton', title: 'Local CLI', frame: { x: 120, y: 150, width: 80, height: 24 }, ancestors: [], siblings: [] };

function fakeAddon(overrides = {}) {
  const calls = [];
  const state = {
    permissions: { status: 'ok', accessibility: true, screenRecording: true, captureSupported: true },
    windowAt: TARGET,
    windows: [TARGET],
    elements: [{ status: 'ok', element: BUTTON, axWarming: false, complete: true }],
    ...overrides,
  };
  let elementCall = 0;
  const handlers = {
    permissions: () => state.permissions,
    windowAt: (input) => ({ status: 'ok', window: state.windowAt && !input.excludeWindowIds.includes(state.windowAt.windowId) ? state.windowAt : null }),
    windows: () => ({ status: 'ok', windows: state.windows }),
    elementAt: () => state.elements[Math.min(elementCall++, state.elements.length - 1)],
    appInfo: (input) => ({ status: 'ok', pid: input.pid, name: 'Cortex Dev', bundleId: 'com.example.dev', executable: '/x/Cortex Dev', bundlePath: '/x' }),
    capture: (input) => ({
      status: 'ok', scale: 2,
      crop: { png: 'Q1JPUA==', width: 1200, height: 800, rect: { x: input.x - 300, y: input.y - 200, width: 600, height: 400 }, point: { x: 600, y: 400 } },
      window: input.includeWindow === false ? null : { png: 'V0lO', width: 1280, height: 960, point: { x: 40, y: 80 } },
    }),
  };
  return {
    calls,
    state,
    run: async (json) => {
      const input = JSON.parse(json);
      calls.push(input);
      return JSON.stringify(handlers[input.op](input));
    },
  };
}

function fixture({ addon = fakeAddon(), platform = 'darwin', windows = [] } = {}) {
  const handlers = new Map();
  const frame = { url: `${APP_URL}/` };
  const main = { mainFrame: frame };
  let clock = 1_000_000;
  let cursor = { x: 150, y: 160 };
  let turnStartedAt = 0;
  const controller = createPointerContextController({
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: (key) => handlers.delete(key) },
    screen: { getCursorScreenPoint: () => cursor },
    BrowserWindow: { getAllWindows: () => windows },
    app: { isPackaged: false },
    getAppUrl: () => APP_URL,
    getMainWebContents: () => main,
    nativeAdapter: addon,
    platform,
    ownPid: 1,
    now: () => clock,
    sleep: async () => {},
    log: { warn() {}, error() {} },
  });
  controller.register();
  const event = { sender: main, senderFrame: frame };
  const f = {
    controller, addon, handlers, event,
    setCursor: (point) => { cursor = point; },
    advance: (ms) => { clock += ms; },
    // Sending records the mark, then the host starts the turn a moment later.
    async send(input = {}) {
      const result = await handlers.get('pointer-context:mark')(event, input);
      clock += 300;
      turnStartedAt = clock;
      return result;
    },
    resolve: (extra = {}) => controller.resolve({ turnStartedAt, ...extra }),
    bridge: (extra = {}) => controller.handleBridgeRequest({ turnStartedAt, ...extra }),
  };
  return f;
}

function overlay({ id, bounds, alwaysOnTop = true, focusable = false, visible = true }) {
  return {
    isDestroyed: () => false,
    isVisible: () => visible,
    isAlwaysOnTop: () => alwaysOnTop,
    isFocusable: () => focusable,
    getMediaSourceId: () => `window:${id}:0`,
    getBounds: () => bounds,
  };
}

test('mark from the workspace records coordinates only; foreign senders are refused', async () => {
  const f = fixture();
  assert.deepEqual(await f.send(), { ok: true });
  assert.deepEqual(f.addon.calls.map((call) => call.op), ['windowAt'], 'a mark never reads AX or captures');
  const foreign = await f.handlers.get('pointer-context:mark')({ sender: {}, senderFrame: { url: `${APP_URL}/` } }, {});
  assert.deepEqual(foreign, { ok: false, reason: 'forbidden' });
  assert.deepEqual(await f.send({ source: 'nope' }), { ok: false, reason: 'invalid_request' });
  assert.deepEqual([...f.handlers.keys()], ['pointer-context:mark']);
});

test('mark is skipped over the composer, over an overlay, and off macOS', async () => {
  const hud = overlay({ id: 5, bounds: { x: 140, y: 150, width: 50, height: 50 } });
  const f = fixture({ windows: [hud, overlay({ id: 6, bounds: { x: 0, y: 0, width: 1, height: 1 }, alwaysOnTop: false, focusable: true })] });
  assert.deepEqual(await f.send({ cursorOverComposer: true }), { ok: false, reason: 'composer' });
  assert.deepEqual(await f.send(), { ok: false, reason: 'overlay' });
  f.setCursor({ x: 400, y: 400 });
  assert.deepEqual(await f.send(), { ok: true });
  assert.deepEqual(f.addon.calls.at(-1).excludeWindowIds, [5], 'only overlays are excluded from the hit test');
  const other = fixture({ platform: 'win32' });
  assert.deepEqual(await other.send(), { ok: false, reason: 'unsupported_platform' });
});

test('a voice mark uses where the cursor was when speech started', async () => {
  const f = fixture();
  f.setCursor({ x: 300, y: 300 });
  f.controller.noteSpeechStart();
  f.setCursor({ x: 10, y: 10 });
  assert.deepEqual(await f.send({ source: 'voice', cursorOverComposer: true }), { ok: true });
  assert.deepEqual({ x: f.addon.calls.at(-1).x, y: f.addon.calls.at(-1).y }, { x: 300, y: 300 });
  // The speech point is consumed by one mark.
  assert.deepEqual(await f.send({ source: 'voice', cursorOverComposer: true }), { ok: false, reason: 'composer' });
});

test('resolve reads the element and captures the marked window', async () => {
  const f = fixture();
  await f.send();
  f.advance(1500);
  f.setCursor({ x: 600, y: 500 });
  const result = await f.resolve();
  assert.equal(result.ok, true);
  assert.equal(result.ageMs, 1800);
  assert.equal(result.cursorMovedSinceMark, true);
  assert.equal(result.windowMovedOrResized, false);
  assert.equal(result.occludedAtPoint, false);
  assert.deepEqual(result.point, { x: 150, y: 160 }, 'the marked point, not the current cursor');
  assert.equal(result.element.title, 'Local CLI');
  assert.equal(result.app.bundleId, 'com.example.dev');
  assert.equal(result.app.isOwnProcess, false);
  assert.deepEqual(result.images.map((image) => image.kind), ['crop', 'window']);
  assert.deepEqual(result.warnings, []);
  const capture = f.addon.calls.find((call) => call.op === 'capture');
  assert.deepEqual({ windowId: capture.windowId, x: capture.x, y: capture.y }, { windowId: 77, x: 150, y: 160 });
});

test('each turn resolves the mark sent with it', async () => {
  const f = fixture();
  await f.send();
  const firstTurn = f.resolve;
  const first = await firstTurn();
  f.advance(60_000);
  f.setCursor({ x: 700, y: 600 });
  await f.send();
  assert.deepEqual((await f.resolve()).point, { x: 700, y: 600 });
  assert.deepEqual(first.point, { x: 150, y: 160 });
  assert.equal((await f.controller.handleBridgeRequest({ turnStartedAt: 1_000_000 + 10 * 60_000 })).payload.code, 'no_mark', 'a turn with no mark of its own gets none');
});

test('Cortex\'s own window is never read through AX (it would crash Electron)', async () => {
  const own = { ...TARGET, pid: 1 }; // fixture ownPid is 1
  const f = fixture({ addon: fakeAddon({ windowAt: own, windows: [own] }) });
  await f.send();
  const result = await f.resolve();
  assert.equal(result.element, null);
  assert.equal(result.app.isOwnProcess, true);
  assert.deepEqual(result.warnings, ['own_window']);
  assert.deepEqual(result.images.map((image) => image.kind), ['crop', 'window'], 'the images still show the spot');
  assert.ok(!f.addon.calls.some((call) => call.op === 'elementAt'), 'no AX call aimed at our own process');
});

test('resolve follows a moved window and reports occlusion', async () => {
  const addon = fakeAddon();
  const f = fixture({ addon });
  await f.send();
  addon.state.windows = [{ ...TARGET, bounds: { ...TARGET.bounds, x: 300, y: 200 } }];
  addon.state.windowAt = { ...TARGET, windowId: 99 }; // another window now covers the spot
  const result = await f.resolve({ includeWindowImage: false });
  assert.equal(result.windowMovedOrResized, true);
  assert.deepEqual(result.point, { x: 350, y: 260 });
  assert.equal(result.occludedAtPoint, true);
  assert.deepEqual(result.warnings, ['window_occluded']);
  assert.deepEqual(result.images.map((image) => image.kind), ['crop']);
});

test('a warming Chromium tree is retried, a settled hollow one is not', async () => {
  const hollow = { status: 'ok', element: { role: 'AXScrollArea', ancestors: [], siblings: [] }, complete: true };
  const warming = fixture({ addon: fakeAddon({ elements: [{ ...hollow, axWarming: true }, hollow, { status: 'ok', element: BUTTON, complete: true }] }) });
  await warming.send();
  assert.equal((await warming.resolve()).element.title, 'Local CLI');
  assert.equal(warming.addon.calls.filter((call) => call.op === 'elementAt').length, 3);

  const settled = fixture({ addon: fakeAddon({ elements: [{ ...hollow, axWarming: false }, { status: 'ok', element: BUTTON }] }) });
  await settled.send();
  assert.equal((await settled.resolve()).element.role, 'AXScrollArea');
  assert.equal(settled.addon.calls.filter((call) => call.op === 'elementAt').length, 1);
});

test('missing permissions degrade, and both missing is an error', async () => {
  const noAx = fixture({ addon: fakeAddon({ permissions: { status: 'ok', accessibility: false, screenRecording: true } }) });
  await noAx.send();
  const partial = await noAx.resolve();
  assert.equal(partial.element, null);
  assert.deepEqual(partial.warnings, ['accessibility_required']);
  assert.equal(partial.images.length, 2);
  assert.ok(!noAx.addon.calls.some((call) => call.op === 'elementAt'));

  const noCapture = fixture({ addon: fakeAddon({ permissions: { status: 'ok', accessibility: true, screenRecording: false } }) });
  await noCapture.send();
  const axOnly = await noCapture.resolve();
  assert.deepEqual(axOnly.images, []);
  assert.deepEqual(axOnly.warnings, ['screen_recording_required']);
  assert.ok(!noCapture.addon.calls.some((call) => call.op === 'capture'));

  const none = fixture({ addon: fakeAddon({ permissions: { status: 'ok', accessibility: false, screenRecording: false } }) });
  await none.send();
  const reply = await none.bridge();
  assert.equal(reply.status, 200);
  assert.equal(reply.payload.code, 'permissions_required');
});

test('bridge replies cover missing, expired and gone marks without throwing', async () => {
  const addon = fakeAddon();
  const f = fixture({ addon });
  assert.equal((await f.controller.handleBridgeRequest({ turnStartedAt: 1_000_000 })).payload.code, 'no_mark');
  assert.equal((await f.controller.handleBridgeRequest({ turnStartedAt: 'x' })).status, 400);
  await f.send();
  f.advance(30 * 60 * 1000 + 1);
  assert.equal((await f.bridge()).payload.code, 'mark_expired');
  await f.send();
  addon.state.windows = [];
  assert.equal((await f.bridge()).payload.code, 'window_gone');
  addon.run = async () => { throw new Error('boom'); };
  const failed = await f.bridge({ fresh: true });
  assert.deepEqual(failed, { status: 500, payload: { ok: false, code: 'internal_error', error: 'Pointer context failed.' } });
});

test('fresh resolve uses the current cursor and never reports cursor movement', async () => {
  const f = fixture();
  f.setCursor({ x: 500, y: 400 });
  const result = await f.controller.resolve({ turnStartedAt: 1, fresh: true });
  assert.equal(result.source, 'fresh');
  assert.deepEqual(result.point, { x: 500, y: 400 });
  assert.equal(result.cursorMovedSinceMark, false);
});

test('dispose removes the IPC handler and forgets marks', async () => {
  const f = fixture();
  await f.send();
  f.controller.dispose();
  assert.equal(f.handlers.size, 0);
  assert.equal((await f.bridge()).payload.code, 'no_mark');
});

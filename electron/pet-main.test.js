'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PET_SIZE_BOUNDS,
  clampBoundsToWorkArea,
  createDesktopPetController,
  petWindowSize,
  pointerMovedPastThreshold,
  pointIsInsideBounds,
  resolvePetActivityTransition,
  sanitizePersistedState,
  sanitizeRunningTasks,
  snapBoundsToWorkArea,
} = require('./pet-main');

function createFakeIpcMain() {
  const handlers = new Map();
  return {
    handlers,
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
  };
}

function createFakePetWindowClass() {
  let nextWebContentsId = 1;
  return class FakePetWindow {
    static instances = [];

    constructor(bounds) {
      this.bounds = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
      this.events = new Map();
      this.destroyed = false;
      this.visible = false;
      this.webContents = {
        id: nextWebContentsId += 1,
        mainFrame: {},
        on() {},
        send() {},
        setWindowOpenHandler() {},
      };
      FakePetWindow.instances.push(this);
    }

    on(name, listener) { this.events.set(name, listener); }
    async loadURL() {}
    setIgnoreMouseEvents(ignore, options) {
      this.ignoreMouseCalls ||= [];
      this.ignoreMouseCalls.push({ ignore, options });
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    getBounds() { return { ...this.bounds }; }
    setBounds(next) {
      this.bounds = { ...this.bounds, ...next };
      this.events.get('move')?.();
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.events.get('closed')?.();
    }
  };
}

async function createPetControllerHarness({
  displayWorkArea = { x: 0, y: 0, width: 1440, height: 900 },
  fetchImpl,
} = {}) {
  const ipcMain = createFakeIpcMain();
  const BrowserWindow = createFakePetWindowClass();
  const display = {
    id: 'primary',
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: displayWorkArea,
  };
  let cursor = { x: 1300, y: 700 };
  let restoreCalls = 0;
  const controller = createDesktopPetController({
    BrowserWindow,
    ipcMain,
    screen: {
      getAllDisplays: () => [display],
      getCursorScreenPoint: () => ({ ...cursor }),
      getDisplayNearestPoint: () => display,
      getPrimaryDisplay: () => display,
    },
    fs: {
      readFileSync: () => JSON.stringify({ version: 2, enabled: true }),
      writeFileSync() {},
      renameSync() {},
      chmodSync() {},
    },
    getAppUrl: () => 'http://127.0.0.1:3000',
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 999 } }),
    restoreMainWindow: async () => { restoreCalls += 1; },
    userDataDir: '/tmp',
    ...(fetchImpl ? { fetchImpl } : {}),
  });
  await controller.start();
  const pet = BrowserWindow.instances[0];
  const event = { sender: pet.webContents, senderFrame: pet.webContents.mainFrame };
  return {
    controller,
    event,
    ipcMain,
    pet,
    restoreCalls: () => restoreCalls,
    setCursor: (next) => { cursor = { ...next }; },
  };
}

test('desktop pet defaults off and rejects malformed persisted values', () => {
  assert.deepEqual(sanitizePersistedState({
    enabled: 'yes',
    size: 'huge',
    followPointer: 1,
    x: Number.NaN,
    y: 41.8,
    displayId: 7,
    transcript: 'must not persist',
  }), {
    version: 2,
    enabled: false,
    size: 'medium',
    followPointer: true,
    y: 42,
    displayId: '7',
  });
  assert.equal(PET_SIZE_BOUNDS.medium.width / PET_SIZE_BOUNDS.medium.height, 12 / 13);
});

test('desktop pet hides legacy auto-saved visibility but keeps a later opt-in', () => {
  assert.equal(sanitizePersistedState({ enabled: true }).enabled, false);
  assert.equal(sanitizePersistedState({ version: 2, enabled: true }).enabled, true);
  assert.equal(sanitizePersistedState(null).enabled, false);
});

test('desktop pet recovery clamps the complete window into a negative-origin display', () => {
  assert.deepEqual(clampBoundsToWorkArea(
    { x: -3000, y: -900, width: 216, height: 234 },
    { x: -1920, y: -400, width: 1920, height: 1080 },
  ), { x: -1920, y: -400, width: 216, height: 234 });

  assert.deepEqual(clampBoundsToWorkArea(
    { x: 500, y: 1000, width: 216, height: 234 },
    { x: 0, y: 0, width: 1440, height: 900 },
  ), { x: 500, y: 666, width: 216, height: 234 });
});

test('desktop pet snaps only when an edge is within the threshold', () => {
  const workArea = { x: 100, y: 40, width: 1000, height: 700 };
  assert.deepEqual(snapBoundsToWorkArea(
    { x: 111, y: 520, width: 168, height: 182 },
    workArea,
  ), { x: 100, y: 520, width: 168, height: 182 });
  assert.deepEqual(snapBoundsToWorkArea(
    { x: 140, y: 520, width: 168, height: 182 },
    workArea,
  ), { x: 140, y: 520, width: 168, height: 182 });
});

test('desktop pet press thresholds distinguish a click from a drag', () => {
  const bounds = { x: 40, y: 60, width: 168, height: 182 };
  assert.equal(pointIsInsideBounds({ x: 40, y: 60 }, bounds), true);
  assert.equal(pointIsInsideBounds({ x: 208, y: 242 }, bounds), false);
  assert.equal(pointerMovedPastThreshold({ x: 100, y: 100 }, { x: 104, y: 102 }), false);
  assert.equal(pointerMovedPastThreshold({ x: 100, y: 100 }, { x: 105, y: 100 }), true);
});

test('desktop pet recovery IPC accepts only the pet top frame and invokes workspace recovery', async () => {
  const harness = await createPetControllerHarness();
  const handler = harness.ipcMain.handlers.get('desktop-pet:open-main-window');
  assert.deepEqual(await handler(harness.event), { opened: true });
  assert.equal(harness.restoreCalls(), 1);

  await assert.rejects(
    () => handler({ sender: { id: 999, mainFrame: {} }, senderFrame: {} }),
    (error) => error?.code === 'DESKTOP_PET_UI_FORBIDDEN',
  );
  await assert.rejects(
    () => handler({ sender: harness.pet.webContents, senderFrame: {} }),
    (error) => error?.code === 'DESKTOP_PET_UI_FORBIDDEN',
  );
  assert.equal(harness.restoreCalls(), 1);
  harness.controller.dispose();
});

test('desktop pet preserves drag movement and does not classify it as a workspace-opening press', async () => {
  const harness = await createPetControllerHarness();
  const beginDrag = harness.ipcMain.handlers.get('desktop-pet:begin-drag');
  const endDrag = harness.ipcMain.handlers.get('desktop-pet:end-drag');

  assert.deepEqual(await beginDrag(harness.event), { started: true });
  harness.setCursor({ x: 1310, y: 700 });
  assert.deepEqual(await endDrag(harness.event), { moved: true });
  assert.equal(harness.pet.getBounds().x, 1272, 'the final drag position snaps to the right edge');
  assert.equal(harness.restoreCalls(), 0);

  harness.setCursor({ x: 1310, y: 720 });
  assert.deepEqual(await beginDrag(harness.event), { started: true });
  harness.setCursor({ x: 1313, y: 720 });
  assert.deepEqual(await endDrag(harness.event), { moved: false });
  assert.equal(harness.pet.getBounds().x, 1272, 'a short press returns minor cursor jitter to its original position');
  assert.equal(harness.restoreCalls(), 0, 'the renderer alone decides when a click invokes recovery');
  harness.controller.dispose();
});

test('desktop pet retains native mouse delivery through an edge-clamped drag release', async () => {
  const harness = await createPetControllerHarness({
    displayWorkArea: { x: 0, y: 24, width: 1440, height: 876 },
  });
  const beginDrag = harness.ipcMain.handlers.get('desktop-pet:begin-drag');
  const endDrag = harness.ipcMain.handlers.get('desktop-pet:end-drag');
  const setIgnoreMouse = harness.ipcMain.handlers.get('desktop-pet:set-ignore-mouse');

  assert.deepEqual(await beginDrag(harness.event), { started: true });
  assert.equal(await setIgnoreMouse(harness.event, true), false, 'an active drag cannot become click-through');
  harness.setCursor({ x: 1300, y: 0 }); // A menu-bar point sits above the work area.
  assert.deepEqual(await endDrag(harness.event), { moved: true });
  assert.equal(harness.pet.ignoreMouseCalls.at(-1).ignore, true, 'release restores click-through when the cursor is outside');
  harness.controller.dispose();
});

test('desktop pet reconciles a Running card that arrives during a short press', async () => {
  let resolveFetch;
  const harness = await createPetControllerHarness({
    fetchImpl: () => new Promise((resolve) => { resolveFetch = resolve; }),
  });
  const ready = harness.ipcMain.handlers.get('desktop-pet:ready');
  const beginDrag = harness.ipcMain.handlers.get('desktop-pet:begin-drag');
  const endDrag = harness.ipcMain.handlers.get('desktop-pet:end-drag');

  await ready(harness.event);
  await Promise.resolve();
  assert.equal(typeof resolveFetch, 'function');
  const spriteOnlyHeight = harness.pet.getBounds().height;
  assert.deepEqual(await beginDrag(harness.event), { started: true });
  resolveFetch({
    ok: true,
    json: async () => ({
      running: [{ id: 'turn-1', provider: 'codex', label: 'Review pet recovery', state: 'running', startedAt: 1 }],
    }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.pet.getBounds().height, spriteOnlyHeight, 'layout stays fixed while a press is active');
  assert.deepEqual(await endDrag(harness.event), { moved: false });
  assert(harness.pet.getBounds().height > spriteOnlyHeight, 'ending the press lays out the new Running card');
  harness.controller.dispose();
});

test('desktop pet celebrates only a same-context normal completion', () => {
  assert.deepEqual(resolvePetActivityTransition('running', 'session-a', {
    activity: 'idle',
    contextId: 'session-a',
  }), { activity: 'success', contextId: 'session-a', celebrate: true });
  assert.deepEqual(resolvePetActivityTransition('running', 'session-a', {
    activity: 'idle',
    contextId: 'session-a',
    outcome: 'stopped',
  }), { activity: 'idle', contextId: 'session-a', celebrate: false });
  assert.deepEqual(resolvePetActivityTransition('review', 'session-a', {
    activity: 'idle',
    contextId: 'session-b',
  }), { activity: 'idle', contextId: 'session-b', celebrate: false });
});

test('running panel grows below the sprite, caps visible rows, and restores the base size', () => {
  assert.deepEqual(petWindowSize('medium', 0), { width: 168, height: 182 });
  assert.deepEqual(petWindowSize('medium', 1), { width: 236, height: 256 });
  assert.deepEqual(petWindowSize('medium', 4), { width: 236, height: 364 });
  assert.deepEqual(petWindowSize('medium', 9), { width: 236, height: 386 });
});

test('running task metadata is allowlisted, bounded, and strips control characters', () => {
  assert.deepEqual(sanitizeRunningTasks([
    {
      id: 'display-1',
      provider: 'codex',
      label: ' Cortex\nworkspace ',
      state: 'running',
      startedAt: 12.6,
      prompt: 'must not cross into the pet',
      sessionId: 'must-not-cross-either',
    },
    { id: 'bad-provider', provider: 'unknown', label: 'No', state: 'running' },
    { id: '', provider: 'claude', label: 'No', state: 'running' },
  ]), [{
    id: 'display-1',
    provider: 'codex',
    label: 'Cortex workspace',
    state: 'running',
    startedAt: 13,
  }]);
});

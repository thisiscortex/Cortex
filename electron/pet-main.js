'use strict';

const fsDefault = require('fs');
const path = require('path');
const { resolveClickArbitration } = require('./chat-hud-bounds');
const { attachPetContextMenu } = require('./pet-context-menu');

const PET_SIZE_BOUNDS = Object.freeze({
  small: Object.freeze({ width: 120, height: 130 }),
  medium: Object.freeze({ width: 168, height: 182 }),
  large: Object.freeze({ width: 216, height: 234 }),
});
// State files older than this stored `enabled: true` automatically at startup,
// so that value is not a user choice and falls back to the hidden default.
const PET_STATE_VERSION = 2;
const DEFAULT_SETTINGS = Object.freeze({ enabled: false, size: 'medium', followPointer: true });
const READY_TIMEOUT_MS = 8000;
const CURSOR_POLL_MS = 50;
const GEOMETRY_DEBOUNCE_MS = 300;
const SNAP_DISTANCE_PX = 18;
const EDGE_MARGIN_PX = 18;
const SUCCESS_DURATION_MS = 1800;
const RUNNING_POLL_MS = 750;
const MAX_RUNNING_TASKS = 20;
const MAX_VISIBLE_RUNNING_TASKS = 4;
const RUNNING_PANEL_HEADER_HEIGHT = 30;
const RUNNING_PANEL_ROW_HEIGHT = 36;
const RUNNING_PANEL_MORE_HEIGHT = 22;
const RUNNING_PANEL_BOTTOM_PADDING = 8;
const RUNNING_PANEL_WIDTHS = Object.freeze({ small: 216, medium: 236, large: 264 });
const PET_PRESS_DRAG_THRESHOLD_PX = 5;
const ACTIVE_ACTIVITIES = new Set(['running', 'review', 'waiting']);
const VALID_ACTIVITIES = new Set(['idle', 'running', 'review', 'waiting', 'success', 'failed']);
const VALID_RUNNING_PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);
const VALID_RUNNING_STATES = new Set(['starting', 'running', 'steering', 'stopping']);

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizePersistedState(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    version: PET_STATE_VERSION,
    enabled: source.version === PET_STATE_VERSION && typeof source.enabled === 'boolean'
      ? source.enabled
      : DEFAULT_SETTINGS.enabled,
    size: Object.prototype.hasOwnProperty.call(PET_SIZE_BOUNDS, source.size) ? source.size : DEFAULT_SETTINGS.size,
    followPointer: typeof source.followPointer === 'boolean' ? source.followPointer : DEFAULT_SETTINGS.followPointer,
    ...(isFiniteNumber(source.x) ? { x: Math.round(source.x) } : {}),
    ...(isFiniteNumber(source.y) ? { y: Math.round(source.y) } : {}),
    ...(typeof source.displayId === 'string' || typeof source.displayId === 'number'
      ? { displayId: String(source.displayId) }
      : {}),
  };
}

function sanitizeRunningTasks(value) {
  if (!Array.isArray(value)) return [];
  const safe = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    if (!VALID_RUNNING_PROVIDERS.has(candidate.provider) || !VALID_RUNNING_STATES.has(candidate.state)) continue;
    const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 128) : '';
    const label = typeof candidate.label === 'string'
      ? candidate.label.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 72)
      : '';
    if (!id || !label) continue;
    safe.push({
      id,
      provider: candidate.provider,
      label,
      state: candidate.state,
      startedAt: isFiniteNumber(candidate.startedAt) ? Math.max(0, Math.round(candidate.startedAt)) : 0,
    });
    if (safe.length >= MAX_RUNNING_TASKS) break;
  }
  return safe;
}

function petWindowSize(size, runningCount = 0) {
  const sprite = PET_SIZE_BOUNDS[size] || PET_SIZE_BOUNDS[DEFAULT_SETTINGS.size];
  const count = Math.max(0, Math.round(runningCount));
  if (!count) return { ...sprite };
  const visibleCount = Math.min(count, MAX_VISIBLE_RUNNING_TASKS);
  return {
    width: Math.max(sprite.width, RUNNING_PANEL_WIDTHS[size] || RUNNING_PANEL_WIDTHS.medium),
    height: sprite.height
      + RUNNING_PANEL_HEADER_HEIGHT
      + visibleCount * RUNNING_PANEL_ROW_HEIGHT
      + (count > visibleCount ? RUNNING_PANEL_MORE_HEIGHT : 0)
      + RUNNING_PANEL_BOTTOM_PADDING,
  };
}

function clampBoundsToWorkArea(bounds, workArea) {
  const maxX = workArea.x + Math.max(0, workArea.width - bounds.width);
  const maxY = workArea.y + Math.max(0, workArea.height - bounds.height);
  return {
    ...bounds,
    x: Math.min(maxX, Math.max(workArea.x, Math.round(bounds.x))),
    y: Math.min(maxY, Math.max(workArea.y, Math.round(bounds.y))),
  };
}

function pointIsInsideBounds(point, bounds) {
  return isFiniteNumber(point?.x)
    && isFiniteNumber(point?.y)
    && isFiniteNumber(bounds?.x)
    && isFiniteNumber(bounds?.y)
    && isFiniteNumber(bounds?.width)
    && isFiniteNumber(bounds?.height)
    && point.x >= bounds.x
    && point.y >= bounds.y
    && point.x < bounds.x + bounds.width
    && point.y < bounds.y + bounds.height;
}

function pointerMovedPastThreshold(start, current, threshold = PET_PRESS_DRAG_THRESHOLD_PX) {
  if (!isFiniteNumber(start?.x) || !isFiniteNumber(start?.y) || !isFiniteNumber(current?.x) || !isFiniteNumber(current?.y)) {
    return false;
  }
  return Math.hypot(current.x - start.x, current.y - start.y) >= threshold;
}

function snapBoundsToWorkArea(bounds, workArea, threshold = SNAP_DISTANCE_PX) {
  const clamped = clampBoundsToWorkArea(bounds, workArea);
  const right = workArea.x + workArea.width - clamped.width;
  const bottom = workArea.y + workArea.height - clamped.height;
  const xDistances = [
    { value: workArea.x, distance: Math.abs(clamped.x - workArea.x) },
    { value: right, distance: Math.abs(clamped.x - right) },
  ].sort((a, b) => a.distance - b.distance);
  const yDistances = [
    { value: workArea.y, distance: Math.abs(clamped.y - workArea.y) },
    { value: bottom, distance: Math.abs(clamped.y - bottom) },
  ].sort((a, b) => a.distance - b.distance);
  return {
    ...clamped,
    x: xDistances[0].distance <= threshold ? xDistances[0].value : clamped.x,
    y: yDistances[0].distance <= threshold ? yDistances[0].value : clamped.y,
  };
}

function resolvePetActivityTransition(currentActivity, currentContextId, update) {
  const activity = VALID_ACTIVITIES.has(update?.activity) ? update.activity : 'idle';
  const contextId = typeof update?.contextId === 'string' ? update.contextId : null;
  const celebrate = activity === 'idle'
    && ACTIVE_ACTIVITIES.has(currentActivity)
    && contextId === currentContextId
    && update?.outcome !== 'stopped';
  return { activity: celebrate ? 'success' : activity, contextId, celebrate };
}

function createDesktopPetController({
  BrowserWindow,
  Menu,
  ipcMain,
  screen,
  fs = fsDefault,
  getAppUrl,
  getMainWindow,
  restoreMainWindow,
  userDataDir,
  onChanged,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || !screen || typeof getAppUrl !== 'function' || typeof getMainWindow !== 'function') {
    throw new Error('Desktop pet controller requires Electron window, IPC, screen, app URL, and main-window services.');
  }

  const statePath = path.join(userDataDir, 'cortex-pet-state.json');
  let persisted = readState();
  let petWindow = null;
  let dismissContextMenu = () => {};
  let readyTimer = null;
  let cursorTimer = null;
  let geometryTimer = null;
  let successTimer = null;
  let runningTimer = null;
  let runningPollInFlight = false;
  let runningTasks = [];
  let lastCursorPayload = null;
  let lastCursorInside = false;
  let hiddenForCapture = false;
  let clickArbitrationMove = null;
  let petDrag = null;
  let programmaticMoveUntil = 0;
  let currentActivity = 'idle';
  let currentContextId = null;
  let preferredPosition = null;

  function readState() {
    try {
      return sanitizePersistedState(JSON.parse(fs.readFileSync(statePath, 'utf8')));
    } catch {
      return sanitizePersistedState(null);
    }
  }

  function writeState() {
    try {
      const temporaryPath = `${statePath}.tmp-${process.pid}`;
      fs.writeFileSync(temporaryPath, JSON.stringify(persisted), { mode: 0o600 });
      fs.renameSync(temporaryPath, statePath);
      try { fs.chmodSync(statePath, 0o600); } catch { /* Best effort on Windows. */ }
    } catch {
      // Losing geometry/preferences is recoverable and must not break the app.
    }
  }

  // Normalize legacy/malformed data immediately so the persisted file never
  // retains unknown fields and is owner-readable before the first move/toggle.
  writeState();

  function publicSettings() {
    return {
      enabled: persisted.enabled,
      size: persisted.size,
      followPointer: persisted.followPointer,
    };
  }

  function status() {
    return {
      available: true,
      open: !!petWindow && !petWindow.isDestroyed(),
      settings: publicSettings(),
    };
  }

  function rendererState() {
    return {
      activity: currentActivity,
      followPointer: persisted.followPointer,
      size: persisted.size,
      runningTasks,
      spriteVersionNumber: 2,
      spritesheetUrl: '/pets/cortex-orbit/spritesheet.webp',
    };
  }

  function notifyChanged() {
    const payload = status();
    const main = getMainWindow();
    if (main && !main.isDestroyed()) {
      try { main.webContents.send('desktop-pet:changed', payload); } catch { /* Window is closing. */ }
    }
    onChanged?.(payload);
  }

  function sendRendererState() {
    if (!petWindow || petWindow.isDestroyed()) return;
    try { petWindow.webContents.send('desktop-pet:state', rendererState()); } catch { /* Reloading/closing. */ }
  }

  function displayForSavedState() {
    const displays = screen.getAllDisplays?.() || [];
    const saved = displays.find((display) => String(display.id) === persisted.displayId);
    if (saved) return saved;
    if (isFiniteNumber(persisted.x) && isFiniteNumber(persisted.y)) {
      return screen.getDisplayNearestPoint?.({ x: persisted.x, y: persisted.y });
    }
    const cursor = screen.getCursorScreenPoint?.() || { x: 0, y: 0 };
    return screen.getDisplayNearestPoint?.(cursor) || screen.getPrimaryDisplay?.() || displays[0];
  }

  function preferredSpriteBounds() {
    const size = PET_SIZE_BOUNDS[persisted.size];
    const display = displayForSavedState();
    const workArea = display?.workArea || display?.bounds || { x: 0, y: 0, width: 1280, height: 800 };
    const hasSavedPosition = isFiniteNumber(persisted.x) && isFiniteNumber(persisted.y);
    const candidate = {
      width: size.width,
      height: size.height,
      x: hasSavedPosition ? persisted.x : workArea.x + workArea.width - size.width - EDGE_MARGIN_PX,
      y: hasSavedPosition ? persisted.y : workArea.y + workArea.height - size.height - EDGE_MARGIN_PX,
    };
    return clampBoundsToWorkArea(candidate, workArea);
  }

  function boundsForPreferredPosition(position = preferredPosition || preferredSpriteBounds()) {
    const size = petWindowSize(persisted.size, runningTasks.length);
    const sprite = PET_SIZE_BOUNDS[persisted.size];
    const spriteOffsetX = Math.round((size.width - sprite.width) / 2);
    const display = screen.getDisplayNearestPoint?.(position) || displayForSavedState();
    const workArea = display?.workArea || display?.bounds || { x: 0, y: 0, width: 1280, height: 800 };
    return clampBoundsToWorkArea({ x: position.x - spriteOffsetX, y: position.y, ...size }, workArea);
  }

  function applyWindowLayout() {
    if (!petWindow || petWindow.isDestroyed() || petDrag) return;
    const next = boundsForPreferredPosition();
    const current = petWindow.getBounds();
    if (
      current.x === next.x
      && current.y === next.y
      && current.width === next.width
      && current.height === next.height
    ) return;
    if (geometryTimer) clearTimeout(geometryTimer);
    geometryTimer = null;
    programmaticMoveUntil = Date.now() + GEOMETRY_DEBOUNCE_MS * 2;
    petWindow.setBounds(next);
  }

  function persistCurrentGeometry({ snap = true } = {}) {
    if (!petWindow || petWindow.isDestroyed()) return;
    const bounds = petWindow.getBounds();
    const sprite = PET_SIZE_BOUNDS[persisted.size];
    const spriteOffsetX = Math.round((bounds.width - sprite.width) / 2);
    const center = { x: bounds.x + Math.round(bounds.width / 2), y: bounds.y + Math.round(bounds.height / 2) };
    const display = screen.getDisplayNearestPoint?.(center) || screen.getPrimaryDisplay?.();
    const workArea = display?.workArea || display?.bounds;
    const settled = workArea
      ? (snap ? snapBoundsToWorkArea(bounds, workArea) : clampBoundsToWorkArea(bounds, workArea))
      : bounds;
    if (settled.x !== bounds.x || settled.y !== bounds.y) {
      programmaticMoveUntil = Date.now() + GEOMETRY_DEBOUNCE_MS * 2;
      petWindow.setBounds(settled);
    }
    persisted = {
      ...persisted,
      x: settled.x + spriteOffsetX,
      y: settled.y,
      ...(display ? { displayId: String(display.id) } : {}),
    };
    preferredPosition = { x: settled.x + spriteOffsetX, y: settled.y };
    writeState();
  }

  function runningTasksEqual(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  async function refreshRunningTasks() {
    if (runningPollInFlight || typeof fetchImpl !== 'function') return;
    runningPollInFlight = true;
    try {
      const response = await fetchImpl(new URL('/api/session/running', getAppUrl()), {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return;
      const payload = await response.json();
      const next = sanitizeRunningTasks(payload?.running);
      if (runningTasksEqual(runningTasks, next)) return;
      runningTasks = next;
      applyWindowLayout();
      sendRendererState();
    } catch {
      // The Next runtime can briefly disappear during startup or reload. Keep
      // the last known list and reconcile on the next bounded poll.
    } finally {
      runningPollInFlight = false;
    }
  }

  function stopRunningFeed() {
    if (runningTimer) clearInterval(runningTimer);
    runningTimer = null;
    runningPollInFlight = false;
    runningTasks = [];
  }

  function startRunningFeed() {
    stopRunningFeed();
    void refreshRunningTasks();
    runningTimer = setInterval(() => { void refreshRunningTasks(); }, RUNNING_POLL_MS);
    runningTimer.unref?.();
  }

  function scheduleGeometryPersistence() {
    if (Date.now() < programmaticMoveUntil || clickArbitrationMove) return;
    if (geometryTimer) clearTimeout(geometryTimer);
    geometryTimer = setTimeout(() => {
      geometryTimer = null;
      persistCurrentGeometry({ snap: true });
    }, GEOMETRY_DEBOUNCE_MS);
    geometryTimer.unref?.();
  }

  function setNativeIgnoreMouse(ignore) {
    if (!petWindow || petWindow.isDestroyed()) return;
    petWindow.setIgnoreMouseEvents(!!ignore, { forward: true });
  }

  function pollCursor() {
    if (!petWindow || petWindow.isDestroyed()) return;
    const point = screen.getCursorScreenPoint?.();
    if (!point) return;
    movePetForPointer(point);
    const bounds = petWindow.getBounds();
    const payload = {
      x: point.x - bounds.x,
      y: point.y - bounds.y,
      inside: point.x >= bounds.x && point.y >= bounds.y && point.x < bounds.x + bounds.width && point.y < bounds.y + bounds.height,
    };
    lastCursorInside = payload.inside;
    // A cursor can leave the clamped pet bounds while crossing a menu bar or
    // taskbar. Keep receiving the release event until the active drag ends;
    // otherwise click-through can strand the cursor-driven drag state.
    if (!payload.inside && !petDrag) setNativeIgnoreMouse(true);
    if (
      !lastCursorPayload
      || payload.x !== lastCursorPayload.x
      || payload.y !== lastCursorPayload.y
      || payload.inside !== lastCursorPayload.inside
    ) {
      lastCursorPayload = payload;
      try { petWindow.webContents.send('desktop-pet:cursor', payload); } catch { /* Reloading/closing. */ }
    }
  }

  function startCursorFeed() {
    stopCursorFeed();
    pollCursor();
    cursorTimer = setInterval(pollCursor, CURSOR_POLL_MS);
    cursorTimer.unref?.();
  }

  function stopCursorFeed() {
    if (cursorTimer) clearInterval(cursorTimer);
    cursorTimer = null;
    lastCursorPayload = null;
    lastCursorInside = false;
  }

  function clearReadyTimer() {
    if (readyTimer) clearTimeout(readyTimer);
    readyTimer = null;
  }

  function destroyWindow() {
    dismissContextMenu();
    dismissContextMenu = () => {};
    clearReadyTimer();
    stopCursorFeed();
    stopRunningFeed();
    hiddenForCapture = false;
    clickArbitrationMove = null;
    petDrag = null;
    const win = petWindow;
    petWindow = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  function assertTopFrame(event) {
    if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) {
      const error = new Error('Desktop pet IPC must originate from the top frame.');
      error.code = 'DESKTOP_PET_UI_FORBIDDEN';
      throw error;
    }
  }

  function assertMainSender(event) {
    const main = getMainWindow();
    if (!main || main.isDestroyed() || event.sender.id !== main.webContents.id) {
      const error = new Error('This desktop pet action can only be performed from the Cortex workspace.');
      error.code = 'DESKTOP_PET_UI_FORBIDDEN';
      throw error;
    }
  }

  function assertPetSender(event) {
    if (!petWindow || petWindow.isDestroyed() || event.sender.id !== petWindow.webContents.id) {
      const error = new Error('This desktop pet action can only be performed by the pet window.');
      error.code = 'DESKTOP_PET_UI_FORBIDDEN';
      throw error;
    }
  }

  function movePetForPointer(point) {
    if (!petDrag || !petWindow || petWindow.isDestroyed()) return;
    const next = { ...petDrag.bounds };
    const deltaX = Math.round(point.x - petDrag.start.x);
    const deltaY = Math.round(point.y - petDrag.start.y);
    next.x += deltaX;
    next.y += deltaY;
    const display = screen.getDisplayNearestPoint?.(point) || displayForSavedState();
    const workArea = display?.workArea || display?.bounds;
    const settled = workArea ? clampBoundsToWorkArea(next, workArea) : next;
    const current = petWindow.getBounds();
    if (
      current.x === settled.x
      && current.y === settled.y
      && current.width === settled.width
      && current.height === settled.height
    ) return;
    programmaticMoveUntil = Date.now() + GEOMETRY_DEBOUNCE_MS * 2;
    petWindow.setBounds(settled);
  }

  function beginPetDrag() {
    if (!petWindow || petWindow.isDestroyed() || clickArbitrationMove || petDrag) return { started: false };
    const point = screen.getCursorScreenPoint?.();
    const bounds = petWindow.getBounds();
    if (!point || !pointIsInsideBounds(point, bounds)) {
      setNativeIgnoreMouse(true);
      return { started: false };
    }
    petDrag = { start: { x: point.x, y: point.y }, bounds };
    return { started: true };
  }

  function endPetDrag() {
    const drag = petDrag;
    if (!drag) return { moved: false };
    const point = screen.getCursorScreenPoint?.();
    if (point) movePetForPointer(point);
    petDrag = null;
    const moved = pointerMovedPastThreshold(drag.start, point);
    if (moved) {
      persistCurrentGeometry({ snap: true });
    } else if (petWindow && !petWindow.isDestroyed()) {
      // Tiny hand jitter still moves the cursor-driven overlay. It is a click,
      // not a position change, so return the pet to the original position while
      // retaining a size update that may have arrived during the press.
      const current = petWindow.getBounds();
      if (current.x !== drag.bounds.x || current.y !== drag.bounds.y) {
        programmaticMoveUntil = Date.now() + GEOMETRY_DEBOUNCE_MS * 2;
        petWindow.setBounds({ ...current, x: drag.bounds.x, y: drag.bounds.y });
      }
    }
    // Running-task data may have changed while the manual gesture held the
    // layout steady. Reconcile it for both clicks and drags before returning.
    applyWindowLayout();
    pollCursor();
    return { moved };
  }

  async function openMainWindow() {
    if (typeof restoreMainWindow !== 'function') {
      const error = new Error('The Cortex workspace recovery action is unavailable.');
      error.code = 'DESKTOP_PET_UI_FORBIDDEN';
      throw error;
    }
    await restoreMainWindow();
    return { opened: true };
  }

  async function ensureWindow() {
    if (!persisted.enabled) return status();
    if (petWindow && !petWindow.isDestroyed()) return status();

    const preferred = preferredSpriteBounds();
    preferredPosition = { x: preferred.x, y: preferred.y };
    const win = new BrowserWindow({
      ...boundsForPreferredPosition(preferredPosition),
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      focusable: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'pet-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    petWindow = win;
    setNativeIgnoreMouse(true);
    dismissContextMenu = attachPetContextMenu({ window: win, Menu, closePet: () => updateSettings({ enabled: false }) });

    try {
      if (process.platform === 'darwin') win.setAlwaysOnTop(true, 'floating');
      win.setVisibleOnAllWorkspaces?.(true, {
        visibleOnFullScreen: true,
        ...(process.platform === 'darwin' ? { skipTransformProcessType: true } : {}),
      });
    } catch {
      // The ordinary alwaysOnTop option remains the safe platform fallback.
    }

    win.on('page-title-updated', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
      try {
        const target = new URL(url);
        const app = new URL(getAppUrl());
        if (
          target.origin === app.origin
          && target.pathname === '/'
          && target.searchParams.get('cortexWindow') === 'pet'
        ) return;
      } catch { /* Invalid URLs are blocked below. */ }
      event.preventDefault();
    });
    win.on('move', scheduleGeometryPersistence);
    win.on('closed', () => {
      if (petWindow === win) {
        petWindow = null;
        petDrag = null;
        clearReadyTimer();
        stopCursorFeed();
        stopRunningFeed();
        notifyChanged();
      }
    });

    clearReadyTimer();
    readyTimer = setTimeout(() => {
      readyTimer = null;
      if (petWindow === win && !win.isDestroyed() && !win.isVisible()) {
        destroyWindow();
        notifyChanged();
      }
    }, READY_TIMEOUT_MS);
    readyTimer.unref?.();

    await win.loadURL(`${getAppUrl()}/?cortexWindow=pet`);
    return status();
  }

  function markReady() {
    clearReadyTimer();
    if (!petWindow || petWindow.isDestroyed()) return rendererState();
    petWindow.showInactive();
    setNativeIgnoreMouse(true);
    startCursorFeed();
    startRunningFeed();
    sendRendererState();
    notifyChanged();
    return rendererState();
  }

  async function start() {
    if (persisted.enabled) await ensureWindow();
    return status();
  }

  async function updateSettings(patch) {
    const source = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const previousSize = persisted.size;
    if (typeof source.enabled === 'boolean') persisted.enabled = source.enabled;
    if (Object.prototype.hasOwnProperty.call(PET_SIZE_BOUNDS, source.size)) persisted.size = source.size;
    if (typeof source.followPointer === 'boolean') persisted.followPointer = source.followPointer;
    writeState();

    if (!persisted.enabled) {
      destroyWindow();
    } else {
      await ensureWindow();
      if (petWindow && !petWindow.isDestroyed() && previousSize !== persisted.size) {
        applyWindowLayout();
      }
      sendRendererState();
    }
    notifyChanged();
    return status();
  }

  async function resetPosition() {
    delete persisted.x;
    delete persisted.y;
    delete persisted.displayId;
    const preferred = preferredSpriteBounds();
    const display = screen.getDisplayNearestPoint?.(preferred) || screen.getPrimaryDisplay?.();
    persisted = {
      ...persisted,
      x: preferred.x,
      y: preferred.y,
      ...(display ? { displayId: String(display.id) } : {}),
    };
    preferredPosition = { x: preferred.x, y: preferred.y };
    writeState();
    if (petWindow && !petWindow.isDestroyed()) {
      programmaticMoveUntil = Date.now() + GEOMETRY_DEBOUNCE_MS * 2;
      petWindow.setBounds(boundsForPreferredPosition(preferredPosition));
    }
    notifyChanged();
    return status();
  }

  function setActivity(update) {
    const transition = resolvePetActivityTransition(currentActivity, currentContextId, update);
    const sameContext = transition.contextId === currentContextId;

    if (successTimer && !(transition.activity === 'idle' && currentActivity === 'success' && sameContext)) {
      clearTimeout(successTimer);
      successTimer = null;
    }
    currentContextId = transition.contextId;

    if (transition.celebrate) {
      currentActivity = 'success';
      successTimer = setTimeout(() => {
        successTimer = null;
        currentActivity = 'idle';
        sendRendererState();
      }, SUCCESS_DURATION_MS);
      successTimer.unref?.();
    } else if (!(transition.activity === 'idle' && currentActivity === 'success' && sameContext && successTimer)) {
      currentActivity = transition.activity;
    }
    sendRendererState();
    return status();
  }

  function currentGeometry() {
    if (!petWindow || petWindow.isDestroyed()) return { bounds: null, visible: false };
    return { bounds: petWindow.getBounds(), visible: petWindow.isVisible() };
  }

  async function prepareCapture() {
    dismissContextMenu();
    const { visible } = currentGeometry();
    if (!visible) return { hidden: false };
    petDrag = null;
    petWindow.hide();
    hiddenForCapture = true;
    return { hidden: true };
  }

  async function restoreCapture() {
    if (!hiddenForCapture) return { restored: false };
    hiddenForCapture = false;
    if (petWindow && !petWindow.isDestroyed() && persisted.enabled) petWindow.showInactive();
    return { restored: true };
  }

  async function beginClickArbitration(point) {
    // The native menu may extend beyond the pet bounds, including when the
    // coordinate action itself does not overlap the pet window.
    dismissContextMenu();
    const { bounds, visible } = currentGeometry();
    const display = screen.getDisplayNearestPoint?.(point);
    const originX = display?.bounds?.x ?? 0;
    const originY = display?.bounds?.y ?? 0;
    const decision = resolveClickArbitration({
      point: { x: point.x - originX, y: point.y - originY },
      hudBounds: bounds ? { ...bounds, x: bounds.x - originX, y: bounds.y - originY } : null,
      hudVisible: visible,
      displaySize: display?.bounds ? { width: display.bounds.width, height: display.bounds.height } : null,
    });
    if (decision.action === 'fail') return { ...decision, reason: 'desktop_pet_collision_unclearable' };
    if (decision.action !== 'move-clear') return decision;
    clickArbitrationMove = { originalBounds: bounds };
    programmaticMoveUntil = Date.now() + 1000;
    petWindow.setBounds({
      ...decision.clearedBounds,
      x: decision.clearedBounds.x + originX,
      y: decision.clearedBounds.y + originY,
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    return { action: 'moved' };
  }

  async function endClickArbitration() {
    if (!clickArbitrationMove) return;
    const { originalBounds } = clickArbitrationMove;
    clickArbitrationMove = null;
    if (petWindow && !petWindow.isDestroyed() && originalBounds) {
      programmaticMoveUntil = Date.now() + 1000;
      petWindow.setBounds(originalBounds);
    }
  }

  ipcMain.handle('desktop-pet:status', (event) => {
    assertTopFrame(event);
    assertMainSender(event);
    return status();
  });
  ipcMain.handle('desktop-pet:update-settings', async (event, patch) => {
    assertTopFrame(event);
    assertMainSender(event);
    return updateSettings(patch);
  });
  ipcMain.handle('desktop-pet:reset-position', async (event) => {
    assertTopFrame(event);
    assertMainSender(event);
    return resetPosition();
  });
  ipcMain.handle('desktop-pet:set-activity', (event, update) => {
    assertTopFrame(event);
    assertMainSender(event);
    return setActivity(update);
  });
  ipcMain.handle('desktop-pet:ready', (event) => {
    assertTopFrame(event);
    assertPetSender(event);
    return markReady();
  });
  ipcMain.handle('desktop-pet:set-ignore-mouse', (event, ignore) => {
    assertTopFrame(event);
    assertPetSender(event);
    // The renderer reports the pointer leaving its hit region, but an active
    // manual drag must retain native mouse delivery through pointer-up.
    const safeIgnore = petDrag ? false : (!!ignore || !lastCursorInside);
    setNativeIgnoreMouse(safeIgnore);
    return safeIgnore;
  });
  ipcMain.handle('desktop-pet:begin-drag', (event) => {
    assertTopFrame(event);
    assertPetSender(event);
    return beginPetDrag();
  });
  ipcMain.handle('desktop-pet:end-drag', (event) => {
    assertTopFrame(event);
    assertPetSender(event);
    return endPetDrag();
  });
  ipcMain.handle('desktop-pet:open-main-window', async (event) => {
    assertTopFrame(event);
    assertPetSender(event);
    return openMainWindow();
  });

  return {
    status,
    start,
    updateSettings,
    resetPosition,
    setActivity,
    prepareCapture,
    restoreCapture,
    beginClickArbitration,
    endClickArbitration,
    suspendForMainClose: destroyWindow,
    dispose() {
      for (const channel of [
        'desktop-pet:status',
        'desktop-pet:update-settings',
        'desktop-pet:reset-position',
        'desktop-pet:set-activity',
        'desktop-pet:ready',
        'desktop-pet:set-ignore-mouse',
        'desktop-pet:begin-drag',
        'desktop-pet:end-drag',
        'desktop-pet:open-main-window',
      ]) ipcMain.removeHandler(channel);
      if (geometryTimer) clearTimeout(geometryTimer);
      if (successTimer) clearTimeout(successTimer);
      destroyWindow();
    },
  };
}

module.exports = {
  DEFAULT_SETTINGS,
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
};

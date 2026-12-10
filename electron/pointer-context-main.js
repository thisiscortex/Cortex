'use strict';

// Pointer context host (macOS). Records where the pointer was when the user
// sent a turn or started speaking, and — only when the agent asks — reads the
// accessibility element under that point and captures that one window.
//
// The renderer can only record a mark (coordinates, never images). Resolving a
// mark is reachable only through the computer-control bridge, which checks the
// per-launch bearer token held by the Next server. Nothing is written to disk.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isExactMainTopFrame } = require('./task-notification-permission-main');
const {
  PointerContextError,
  validateMarkRequest,
  validateResolveRequest,
  chooseMarkPoint,
  createMarkStore,
  sameBounds,
  translatePoint,
  cursorMoved,
  isHollowElement,
  windowIdFromMediaSourceId,
} = require('./pointer-context-policy');

const MAX_EXCLUDED_WINDOWS = 64;

function createNativeLoader({ app, resourcesPath = process.resourcesPath }) {
  let adapter = null;
  let adapterVersion = '';
  return function native() {
    if (app?.isPackaged) {
      if (!adapter) adapter = require(path.join(resourcesPath, 'pointer-context.node'));
      return adapter;
    }
    // Development: dlopen caches by path, so load a content-addressed copy and a
    // rebuilt addon is picked up without restarting Electron.
    const source = path.join(__dirname, '../native/pointer-context/build/pointer.node');
    const stat = fs.statSync(source);
    const version = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    if (!adapter || version !== adapterVersion) {
      const bytes = fs.readFileSync(source);
      const digest = crypto.createHash('sha256').update(bytes).digest('hex');
      const immutable = path.join(path.dirname(source), `pointer-${digest}.node`);
      if (!fs.existsSync(immutable)) fs.writeFileSync(immutable, bytes, { flag: 'wx', mode: 0o600 });
      if (crypto.createHash('sha256').update(fs.readFileSync(immutable)).digest('hex') !== digest) {
        throw new Error('Invalid pointer-context build.');
      }
      adapter = require(immutable);
      adapterVersion = version;
    }
    return adapter;
  };
}

function createPointerContextController({
  ipcMain,
  screen,
  BrowserWindow,
  app,
  getAppUrl,
  getMainWebContents,
  nativeAdapter = null,
  platform = process.platform,
  ownPid = process.pid,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  // Measured on Electron 45: the web tree appears ~2.05 s after accessibility is
  // switched on for a process, whether or not it is polled meanwhile. Allow ~3 s.
  // Only the first resolve for a process pays this.
  warmupAttempts = 13,
  warmupDelayMs = 250,
  log = console,
} = {}) {
  const store = createMarkStore({ now });
  const loadNative = nativeAdapter ? () => nativeAdapter : createNativeLoader({ app });
  let speechStart = null;
  let registered = false;

  async function run(input) {
    let adapter;
    try {
      adapter = loadNative();
    } catch (error) {
      log.warn?.('[pointer-context] native addon unavailable:', error?.message || error);
      throw new PointerContextError('native_unavailable', 'Pointer context is unavailable in this build.', 503);
    }
    return JSON.parse(await adapter.run(JSON.stringify(input)));
  }

  // Cortex's own always-on-top or non-focusable windows (Chat HUD, desktop pet,
  // macro HUD, installed-app overlays) are never what the user points at.
  function overlayWindows() {
    const overlays = [];
    for (const win of BrowserWindow?.getAllWindows?.() || []) {
      try {
        if (win.isDestroyed() || !win.isVisible()) continue;
        if (!win.isAlwaysOnTop() && win.isFocusable()) continue;
        const id = windowIdFromMediaSourceId(win.getMediaSourceId());
        if (id) overlays.push({ id, bounds: win.getBounds() });
      } catch { /* a window closing mid-scan is simply skipped */ }
      if (overlays.length >= MAX_EXCLUDED_WINDOWS) break;
    }
    return overlays;
  }

  function insideAny(point, overlays) {
    return overlays.some(({ bounds }) => bounds
      && point.x >= bounds.x && point.x < bounds.x + bounds.width
      && point.y >= bounds.y && point.y < bounds.y + bounds.height);
  }

  async function windowAt(point, overlays) {
    const hit = await run({ op: 'windowAt', x: point.x, y: point.y, excludeWindowIds: overlays.map((o) => o.id) });
    return hit.status === 'ok' && hit.window ? hit.window : null;
  }

  function noteSpeechStart() {
    if (platform !== 'darwin') return;
    try {
      const point = screen.getCursorScreenPoint();
      speechStart = { point: { x: point.x, y: point.y }, t: now() };
    } catch { /* the mark falls back to the send-time cursor */ }
  }

  async function mark(input) {
    const request = validateMarkRequest(input);
    if (platform !== 'darwin') return { ok: false, reason: 'unsupported_platform' };
    const chosen = chooseMarkPoint({
      source: request.source,
      cursorOverComposer: request.cursorOverComposer,
      cursorPoint: screen.getCursorScreenPoint(),
      speechStart,
      now: now(),
    });
    if (request.source === 'voice') speechStart = null; // one utterance, one mark
    if (!chosen.point) return { ok: false, reason: chosen.skipped };
    const overlays = overlayWindows();
    if (insideAny(chosen.point, overlays)) return { ok: false, reason: 'overlay' };
    const window = await windowAt(chosen.point, overlays);
    store.add({
      source: request.source,
      point: chosen.point,
      window: window ? { windowId: window.windowId, pid: window.pid, bounds: window.bounds, title: window.title, ownerName: window.ownerName } : null,
      t: now(),
    });
    return { ok: true };
  }

  async function readElement(point, pid) {
    let result = await run({ op: 'elementAt', x: point.x, y: point.y, pid });
    const warming = result.axWarming === true;
    // Chromium builds its web tree only after accessibility is switched on for
    // the process, which takes about two seconds the first time.
    for (let attempt = 1; attempt < warmupAttempts && warming && result.status === 'ok' && isHollowElement(result.element); attempt++) {
      await sleep(warmupDelayMs);
      result = await run({ op: 'elementAt', x: point.x, y: point.y, pid });
    }
    return result;
  }

  async function resolve(input) {
    const request = validateResolveRequest(input);
    if (platform !== 'darwin') throw new PointerContextError('unsupported_platform', 'Pointer context is available on macOS only.');
    const permissions = await run({ op: 'permissions' });
    if (!permissions.accessibility && !permissions.screenRecording) {
      throw new PointerContextError('permissions_required',
        'Pointer context needs Accessibility or Screen Recording for Cortex (System Settings → Privacy & Security).');
    }
    const cursorNow = screen.getCursorScreenPoint();
    const overlays = overlayWindows();
    let marked;
    if (request.fresh) {
      const window = await windowAt(cursorNow, overlays);
      marked = { source: 'fresh', point: { x: cursorNow.x, y: cursorNow.y }, window, t: now() };
    } else {
      const { mark: found, expired } = store.forTurn(request.turnStartedAt);
      if (!found) {
        throw expired
          ? new PointerContextError('mark_expired', 'The pointer position recorded with this message has expired.')
          : new PointerContextError('no_mark', 'No pointer position was recorded with the message that started this turn.');
      }
      marked = found;
    }
    if (!marked.window) throw new PointerContextError('no_window', 'No window was under the pointer.');

    const current = (await run({ op: 'windows', windowId: marked.window.windowId })).windows?.[0];
    if (!current) throw new PointerContextError('window_gone', 'The window under the pointer has closed.');
    const windowMovedOrResized = !sameBounds(marked.window.bounds, current.bounds);
    const point = translatePoint(marked.point, marked.window.bounds, current.bounds);
    const top = await windowAt(point, overlays);
    const occludedAtPoint = top?.windowId !== current.windowId;

    const warnings = [];
    if (!permissions.accessibility) warnings.push('accessibility_required');
    if (!permissions.screenRecording) warnings.push('screen_recording_required');
    if (occludedAtPoint) warnings.push('window_occluded');

    let element = null;
    let elementComplete = false;
    // Cortex's own window: the addon cannot read our own accessibility tree
    // from a worker thread (AppKit would run it in-process and crash Electron).
    // The images still show what the pointer was on.
    const ownWindow = current.pid === ownPid;
    if (ownWindow) warnings.push('own_window');
    if (permissions.accessibility && !ownWindow) {
      const read = await readElement(point, current.pid);
      if (read.status === 'ok') {
        element = read.element || null;
        elementComplete = read.complete === true;
      } else {
        warnings.push(`ax_${read.status}`);
      }
    }

    const info = await run({ op: 'appInfo', pid: current.pid });
    const images = [];
    let cropRect = null;
    if (permissions.screenRecording) {
      const shot = await run({ op: 'capture', windowId: current.windowId, x: point.x, y: point.y, includeWindow: request.includeWindowImage });
      if (shot.status === 'ok') {
        cropRect = shot.crop.rect;
        images.push({ kind: 'crop', mimeType: 'image/png', data: shot.crop.png, width: shot.crop.width, height: shot.crop.height, point: shot.crop.point });
        if (shot.window) {
          images.push({ kind: 'window', mimeType: 'image/png', data: shot.window.png, width: shot.window.width, height: shot.window.height, point: shot.window.point });
        }
      } else {
        warnings.push(`capture_${shot.status}`);
      }
    }

    return {
      ok: true,
      source: marked.source,
      ageMs: Math.max(0, now() - marked.t),
      cursorMovedSinceMark: marked.source !== 'fresh' && cursorMoved(marked.point, cursorNow),
      windowMovedOrResized,
      occludedAtPoint,
      point,
      warnings,
      app: {
        pid: current.pid,
        name: info.status === 'ok' ? info.name : current.ownerName,
        bundleId: info.status === 'ok' ? info.bundleId : '',
        executable: info.status === 'ok' ? info.executable : '',
        bundlePath: info.status === 'ok' ? info.bundlePath : '',
        isOwnProcess: current.pid === ownPid,
      },
      window: { windowId: current.windowId, title: current.title, ownerName: current.ownerName, bounds: current.bounds },
      element,
      elementComplete,
      cropRect,
      images,
    };
  }

  /** Bridge entry point: never throws; maps domain errors to a JSON reply. */
  async function handleBridgeRequest(body) {
    try {
      return { status: 200, payload: await resolve(body) };
    } catch (error) {
      if (error instanceof PointerContextError) {
        return { status: error.status, payload: { ok: false, code: error.code, error: error.message } };
      }
      log.error?.('[pointer-context] resolve failed:', error);
      return { status: 500, payload: { ok: false, code: 'internal_error', error: 'Pointer context failed.' } };
    }
  }

  function trusted(event) {
    return isExactMainTopFrame(event, getMainWebContents, getAppUrl);
  }

  function register() {
    if (registered) return;
    registered = true;
    ipcMain.handle('pointer-context:mark', async (event, input) => {
      if (!trusted(event)) return { ok: false, reason: 'forbidden' };
      try {
        return await mark(input);
      } catch (error) {
        return { ok: false, reason: error instanceof PointerContextError ? error.code : 'internal_error' };
      }
    });
  }

  function dispose() {
    if (registered) {
      ipcMain.removeHandler('pointer-context:mark');
      registered = false;
    }
    store.clear();
    speechStart = null;
  }

  return { register, dispose, mark, resolve, handleBridgeRequest, noteSpeechStart, overlayWindows };
}

module.exports = { createPointerContextController };

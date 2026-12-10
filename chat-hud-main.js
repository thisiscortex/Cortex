'use strict';

const path = require('path');
const fsDefault = require('fs');
const {
  buildChatHudUrl,
  isSameOriginAsApp,
  isSameProvider,
} = require('./chat-hud-url');
const { LINUX_CURSOR_POLL_INTERVAL_MS, createCursorChangeTracker } = require('./chat-hud-cursor');
const { resolveClickArbitration, resolveCaptureExclusion } = require('./chat-hud-bounds');

const DEFAULT_BOUNDS = { width: 620, height: 320 };
const MIN_BOUNDS = { minWidth: 380, minHeight: 160 };
const GEOMETRY_DEBOUNCE_MS = 250;
const READY_TIMEOUT_MS = 8000;
const MIN_ONSCREEN_OVERLAP_PX = 40;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidGeometry(geometry) {
  return !!geometry
    && isFiniteNumber(geometry.x)
    && isFiniteNumber(geometry.y)
    && isFiniteNumber(geometry.width)
    && isFiniteNumber(geometry.height)
    && geometry.width >= MIN_BOUNDS.minWidth
    && geometry.height >= MIN_BOUNDS.minHeight;
}

/** True when `geometry`'s rectangle overlaps `display.bounds` by at least `MIN_ONSCREEN_OVERLAP_PX` on both axes. */
function intersectsDisplay(geometry, displayBounds) {
  const overlapX = Math.min(geometry.x + geometry.width, displayBounds.x + displayBounds.width) - Math.max(geometry.x, displayBounds.x);
  const overlapY = Math.min(geometry.y + geometry.height, displayBounds.y + displayBounds.height) - Math.max(geometry.y, displayBounds.y);
  return overlapX >= MIN_ONSCREEN_OVERLAP_PX && overlapY >= MIN_ONSCREEN_OVERLAP_PX;
}

/**
 * Electron controller for the plans/cortex-chat-hud singleton HUD window.
 * Follows the dependency-injected style of electron/accountant-main.js
 * rather than growing electron/main.js, and reuses the always-on-top /
 * frameless / dedicated-preload shape electron/main.js already established
 * for the action-macro HUD (`ensureMacroHudWindow`).
 *
 * This controller owns only the window, its IPC, and its geometry file. The
 * Next server remains the durable turn/session owner; the HUD renderer talks
 * to the same session routes and the new live-turn broker the main window
 * uses (plans/cortex-chat-hud/03-target-architecture.md §4).
 */
function createChatHudController({
  BrowserWindow,
  ipcMain,
  screen,
  shell,
  fs = fsDefault,
  getAppUrl,
  getMainWindow,
  attachedViewCoordinator,
  userDataDir,
  app,
  isFlagEnabled = () => process.env.CORTEX_CHAT_HUD === '1',
  onChanged,
  /**
   * Bounds/visibility publisher for the computer-control bridge's capture
   * exclusion and click arbitration (plans/cortex-chat-hud/03-target-architecture.md
   * §9). Called with `{bounds, visible}` on create/move/resize/show/hide/destroy,
   * debounced alongside the geometry writer. This is a geometry input only —
   * the callback receives no transcript, prompt, or other content.
   */
  onBoundsChanged,
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || typeof getAppUrl !== 'function' || typeof getMainWindow !== 'function') {
    throw new Error('Chat HUD controller requires Electron window, IPC, app URL, and main-window services.');
  }

  let hudWindow = null;
  let currentTarget = null;
  let hidMainWindowForHud = false;
  let readyTimer = null;
  let geometryTimer = null;
  let pendingGeometry = null;

  const geometryPath = userDataDir ? path.join(userDataDir, 'chat-hud-state.json') : null;

  function status() {
    return {
      available: isFlagEnabled(),
      open: !!hudWindow && !hudWindow.isDestroyed(),
      target: currentTarget,
    };
  }

  function notifyChanged(statusOverride) {
    // `destroyHudWindow()` (called by close before this) already clears
    // `currentTarget`, so a plain `status()` here would always report
    // `target: null` on close — the one moment a listener most needs the
    // identity, to reconcile the main window onto the session the HUD was
    // just showing. `closeHud` passes the pre-teardown status explicitly.
    const payload = statusOverride ?? status();
    const win = getMainWindow?.();
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.send('chat-hud:changed', payload);
      } catch {
        // Main window may be mid-teardown; the next open/close call will resync.
      }
    }
    onChanged?.(payload);
  }

  function appOrigin() {
    return new URL(getAppUrl()).origin;
  }

  function assertMainWindowSender(event) {
    const win = getMainWindow?.();
    if (!win || win.isDestroyed() || event.sender.id !== win.webContents.id) {
      const error = new Error('The chat HUD can only be opened from the Cortex workspace.');
      error.code = 'CHAT_HUD_UI_FORBIDDEN';
      throw error;
    }
  }

  function assertMainOrHudSender(event) {
    const win = getMainWindow?.();
    const fromMain = !!win && !win.isDestroyed() && event.sender.id === win.webContents.id;
    const fromHud = !!hudWindow && !hudWindow.isDestroyed() && event.sender.id === hudWindow.webContents.id;
    if (!fromMain && !fromHud) {
      const error = new Error('This action can only be performed by the Cortex workspace or the chat HUD.');
      error.code = 'CHAT_HUD_UI_FORBIDDEN';
      throw error;
    }
  }

  function assertHudSender(event) {
    if (!hudWindow || hudWindow.isDestroyed() || event.sender.id !== hudWindow.webContents.id) {
      const error = new Error('This action can only be performed by the chat HUD window.');
      error.code = 'CHAT_HUD_UI_FORBIDDEN';
      throw error;
    }
  }

  function assertTopFrame(event) {
    // Electron's `event.senderFrame` is the frame that actually invoked the
    // handler; a subframe (e.g. an embedded iframe) must never carry HUD
    // window authority.
    const frame = event.senderFrame;
    if (frame && event.sender && frame !== event.sender.mainFrame) {
      const error = new Error('Chat HUD IPC must originate from the top frame.');
      error.code = 'CHAT_HUD_UI_FORBIDDEN';
      throw error;
    }
  }

  function readGeometry() {
    if (!geometryPath) return null;
    try {
      const raw = fs.readFileSync(geometryPath, 'utf8');
      const parsed = JSON.parse(raw);
      return isValidGeometry(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeGeometryNow(geometry) {
    if (!geometryPath || !isValidGeometry(geometry)) return;
    try {
      const tmpPath = `${geometryPath}.tmp-${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify({ x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height }));
      fs.renameSync(tmpPath, geometryPath);
    } catch {
      // Geometry persistence is best-effort; losing it only means the next
      // open recenters instead of restoring the last position.
    }
  }

  let boundsTimer = null;
  function publishBoundsChanged(bounds, visible) {
    if (!onBoundsChanged) return;
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      boundsTimer = null;
      try {
        onBoundsChanged({ bounds, visible });
      } catch {
        // The bridge's own guard logic must never be able to break the HUD window itself.
      }
    }, GEOMETRY_DEBOUNCE_MS);
    if (boundsTimer && typeof boundsTimer.unref === 'function') boundsTimer.unref();
  }

  function scheduleGeometryWrite(geometry) {
    pendingGeometry = geometry;
    if (geometryTimer) clearTimeout(geometryTimer);
    geometryTimer = setTimeout(() => {
      if (pendingGeometry) writeGeometryNow(pendingGeometry);
      geometryTimer = null;
    }, GEOMETRY_DEBOUNCE_MS);
    if (geometryTimer && typeof geometryTimer.unref === 'function') geometryTimer.unref();
  }

  function resolveInitialBounds() {
    const saved = readGeometry();
    if (saved && screen) {
      const displays = screen.getAllDisplays?.() || [];
      const onAnyDisplay = displays.some((d) => intersectsDisplay(saved, d.bounds));
      if (onAnyDisplay) return saved;
    }
    // Center above the bottom of the display nearest the cursor.
    let display = null;
    if (screen) {
      const point = screen.getCursorScreenPoint?.() || { x: 0, y: 0 };
      display = screen.getDisplayNearestPoint?.(point) || screen.getPrimaryDisplay?.();
    }
    const bounds = display?.workArea || { x: 0, y: 0, width: 1280, height: 800 };
    const width = DEFAULT_BOUNDS.width;
    const height = DEFAULT_BOUNDS.height;
    return {
      x: Math.round(bounds.x + (bounds.width - width) / 2),
      y: Math.round(bounds.y + bounds.height - height - 24),
      width,
      height,
    };
  }

  function clearReadyTimer() {
    if (readyTimer) {
      clearTimeout(readyTimer);
      readyTimer = null;
    }
  }

  // The HUD is a frameless, transparent, always-on-top floating-level window —
  // the same window shape Spotlight-style utilities use, and on macOS those
  // are conventionally LSUIElement apps with no Dock tile at all. Cortex is
  // not one of those: it must always keep its Dock icon. But once
  // hideMainWindowForHud() hides the only ordinary window, this floating
  // panel is briefly (or, if markReady never fires, indefinitely) the sole
  // window on screen, and macOS's Dock has been observed dropping the tile
  // in exactly that state even though nothing here ever calls
  // `app.dock.hide()`. So pin it back explicitly at every step of the
  // hide/show cycle rather than trusting the OS to have kept it — cheaper than
  // chasing which macOS release causes it.
  //
  // `app.dock.show()` is NOT the idempotent no-op it was assumed to be: it
  // re-adds the tile via the activation policy, and macOS then re-renders it
  // from whatever icon the app set at runtime. Packaged builds never call
  // `dock.setIcon` (electron/main.js does it only under `isDev`) because the
  // bundle's own .icns is supposed to cover it — so a redundant show() on
  // release left a tile with no runtime icon, drawn a few pixels wide next to
  // the full-size ones. Dev never showed it precisely because it does set the
  // icon. Guard on `isVisible()` so the safety net only fires when the tile is
  // actually gone, which is the only case it was ever meant to cover.
  function pinDockVisible() {
    if (process.platform === 'darwin' && app?.dock) {
      try {
        if (app.dock.isVisible?.() === false) app.dock.show();
      } catch {
        // Best-effort: a missing Dock tile is a cosmetic regression, not
        // worth failing the open/close flow over.
      }
    }
  }

  async function restoreMainWindowIfHidden() {
    if (!hidMainWindowForHud) return;
    hidMainWindowForHud = false;
    attachedViewCoordinator?.restoreAll?.();
    const win = getMainWindow?.();
    if (win && !win.isDestroyed()) {
      win.show();
    }
    pinDockVisible();
  }

  async function hideMainWindowForHud() {
    const win = getMainWindow?.();
    if (!win || win.isDestroyed() || !win.isVisible?.()) {
      hidMainWindowForHud = false;
      return;
    }
    attachedViewCoordinator?.hideAll?.();
    win.hide();
    hidMainWindowForHud = true;
    pinDockVisible();
  }

  // Linux has no OS primitive for "ignore mouse but still forward move
  // events" the way macOS/Windows `setIgnoreMouseEvents(ignore, {forward:true})`
  // does, so on Linux the controller polls the cursor and forwards
  // window-local points to the renderer's own DOM hit test instead
  // (plans/cortex-chat-hud/03-target-architecture.md §7, point 5).
  let linuxCursorTimer = null;
  let linuxCursorTracker = null;

  function startLinuxCursorFeed(win) {
    if (process.platform !== 'linux' || !screen?.getCursorScreenPoint) return;
    stopLinuxCursorFeed();
    linuxCursorTracker = createCursorChangeTracker((point) => {
      if (!win.isDestroyed()) win.webContents.send('chat-hud:cursor', point);
    });
    linuxCursorTimer = setInterval(() => {
      if (win.isDestroyed()) {
        stopLinuxCursorFeed();
        return;
      }
      const zoom = win.webContents.getZoomFactor?.() || 1;
      linuxCursorTracker.poll(screen.getCursorScreenPoint(), win.getBounds(), zoom);
    }, LINUX_CURSOR_POLL_INTERVAL_MS);
    if (linuxCursorTimer && typeof linuxCursorTimer.unref === 'function') linuxCursorTimer.unref();
  }

  function stopLinuxCursorFeed() {
    if (linuxCursorTimer) clearInterval(linuxCursorTimer);
    linuxCursorTimer = null;
    linuxCursorTracker = null;
  }

  function destroyHudWindow() {
    clearReadyTimer();
    stopLinuxCursorFeed();
    if (hudWindow && !hudWindow.isDestroyed()) hudWindow.destroy();
    hudWindow = null;
    currentTarget = null;
  }

  async function closeHud({ isQuit = false } = {}) {
    const closedTarget = currentTarget;
    destroyHudWindow();
    if (!isQuit) await restoreMainWindowIfHidden();
    else hidMainWindowForHud = false; // Never restore on quit.
    notifyChanged({ ...status(), target: closedTarget });
    return status();
  }

  function wireWindowEvents(win) {
    win.on('page-title-updated', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      if (isSameOriginAsApp(getAppUrl(), url)) return;
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
    });
    win.on('move', () => {
      if (win.isDestroyed()) return;
      scheduleGeometryWrite(win.getBounds());
      publishBoundsChanged(win.getBounds(), win.isVisible());
    });
    win.on('resize', () => {
      if (win.isDestroyed()) return;
      scheduleGeometryWrite(win.getBounds());
      publishBoundsChanged(win.getBounds(), win.isVisible());
    });
    win.on('show', () => publishBoundsChanged(win.getBounds(), true));
    win.on('hide', () => publishBoundsChanged(win.getBounds(), false));
    win.on('closed', () => {
      if (hudWindow === win) {
        const closedTarget = currentTarget;
        hudWindow = null;
        currentTarget = null;
        clearReadyTimer();
        publishBoundsChanged(null, false);
        void restoreMainWindowIfHidden().then(() => notifyChanged({ ...status(), target: closedTarget }));
      }
    });
  }

  async function open(identity) {
    if (!isFlagEnabled()) {
      const error = new Error('Chat HUD is not enabled.');
      error.code = 'CHAT_HUD_DISABLED';
      throw error;
    }

    const url = buildChatHudUrl(getAppUrl(), identity); // throws on invalid identity

    if (hudWindow && !hudWindow.isDestroyed()) {
      const sameProvider = isSameProvider(currentTarget, identity);
      currentTarget = identity;
      if (hudWindow.isMinimized()) hudWindow.restore();
      hudWindow.show();
      hudWindow.focus();
      if (sameProvider) {
        hudWindow.webContents.send('chat-hud:goto', identity);
      } else {
        clearReadyTimer();
        await hudWindow.loadURL(url);
      }
      notifyChanged();
      return status();
    }

    const bounds = resolveInitialBounds();
    const win = new BrowserWindow({
      ...bounds,
      minWidth: MIN_BOUNDS.minWidth,
      minHeight: MIN_BOUNDS.minHeight,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: process.platform !== 'darwin',
      hasShadow: false,
      roundedCorners: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'chat-hud-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    hudWindow = win;
    currentTarget = identity;

    if (process.platform === 'darwin') {
      try {
        win.setAlwaysOnTop(true, 'floating');
        win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
      } catch {
        // Best-effort: fall back to the ordinary always-on-top level set above.
      }
    }

    wireWindowEvents(win);
    publishBoundsChanged(win.getBounds(), false); // created hidden (show: false above); markReady()/show() publishes visible=true.

    await hideMainWindowForHud();

    clearReadyTimer();
    readyTimer = setTimeout(() => {
      readyTimer = null;
      if (hudWindow === win && !win.isDestroyed() && !win.isVisible()) {
        // The renderer never signaled ready — fail closed rather than leave an
        // invisible always-on-top window the user cannot see or dismiss.
        void closeHud();
      }
    }, READY_TIMEOUT_MS);
    if (readyTimer && typeof readyTimer.unref === 'function') readyTimer.unref();

    await win.loadURL(url);
    notifyChanged();
    return status();
  }

  function markReady(identity) {
    clearReadyTimer();
    if (!hudWindow || hudWindow.isDestroyed()) return;
    currentTarget = identity || currentTarget;
    hudWindow.show();
    hudWindow.focus();
    pinDockVisible();
    startLinuxCursorFeed(hudWindow);
    notifyChanged();
  }

  // ── Screen-capture and input arbitration (03-target-architecture.md §9) ──
  // Called by the computer-control bridge, not IPC — both live in the same
  // Electron main process, so this is a same-process live query rather than
  // the debounced bounds-publish/cache the doc sketches; it's simpler and
  // can't go stale, at the cost of not matching that exact mechanism.
  //
  // `setContentProtection(true)` exclusion is not used here: the doc
  // requires it be verified per platform/capture backend before trusting it,
  // and that verification needs a real display this environment cannot
  // provide. Every capture therefore takes the documented hide/restore
  // fallback unconditionally.
  const CLICK_ARBITRATION_SETTLE_MS = 60;
  let hiddenForCapture = false;
  let clickArbitrationMove = null; // { originalBounds } while a click has moved the HUD out of the way

  function currentHudGeometry() {
    if (!hudWindow || hudWindow.isDestroyed()) return { bounds: null, visible: false };
    return { bounds: hudWindow.getBounds(), visible: hudWindow.isVisible() };
  }

  /** Before a screenshot/display-inspection tool runs. Always pair with `restoreCapture()`, including on tool error. */
  async function prepareCapture() {
    const { visible } = currentHudGeometry();
    const decision = resolveCaptureExclusion({ hudVisible: visible, contentProtectionVerified: false });
    if (decision.action !== 'hide-restore') return { hidden: false };
    hudWindow.hide();
    hiddenForCapture = true;
    return { hidden: true };
  }

  /** Safe to call even when `prepareCapture()` was a no-op or the window closed meanwhile. */
  async function restoreCapture() {
    if (!hiddenForCapture) return { restored: false };
    hiddenForCapture = false;
    if (hudWindow && !hudWindow.isDestroyed()) hudWindow.show();
    return { restored: true };
  }

  /**
   * Before a screen-coordinate mouse action. `point` is in Electron's global
   * screen coordinates. A `'moved'` result must be paired with
   * `endClickArbitration()` after the action runs (in a `finally`); a
   * `'fail'` result means the caller must not perform the action at all.
   */
  async function beginClickArbitration(point) {
    const { bounds, visible } = currentHudGeometry();
    const display = screen?.getDisplayNearestPoint?.(point);
    const displaySize = display?.bounds ? { width: display.bounds.width, height: display.bounds.height } : null;
    // resolveClickArbitration reasons with the target display's origin at
    // (0, 0); translate into/out of Electron's global coordinates so a
    // secondary display that isn't at the origin still resolves correctly.
    const originX = display?.bounds?.x ?? 0;
    const originY = display?.bounds?.y ?? 0;
    const localPoint = { x: point.x - originX, y: point.y - originY };
    const localBounds = bounds ? { ...bounds, x: bounds.x - originX, y: bounds.y - originY } : null;
    const decision = resolveClickArbitration({ point: localPoint, hudBounds: localBounds, hudVisible: visible, displaySize });
    if (decision.action !== 'move-clear') return decision; // 'pass' or 'fail'
    clickArbitrationMove = { originalBounds: bounds };
    hudWindow.setBounds({
      ...decision.clearedBounds,
      x: decision.clearedBounds.x + originX,
      y: decision.clearedBounds.y + originY,
    });
    // Best-effort settle: setBounds can complete a frame or two before the OS
    // has actually repositioned the window, and the caller clicks immediately after.
    await new Promise((resolve) => setTimeout(resolve, CLICK_ARBITRATION_SETTLE_MS));
    return { action: 'moved' };
  }

  /** Always safe to call, including when `beginClickArbitration()` returned `'pass'` or `'fail'`. */
  async function endClickArbitration() {
    if (!clickArbitrationMove) return;
    const { originalBounds } = clickArbitrationMove;
    clickArbitrationMove = null;
    if (hudWindow && !hudWindow.isDestroyed() && originalBounds) hudWindow.setBounds(originalBounds);
  }

  ipcMain.handle('chat-hud:status', () => status());

  ipcMain.handle('chat-hud:open', async (event, identity) => {
    assertTopFrame(event);
    assertMainWindowSender(event);
    return open(identity);
  });

  ipcMain.handle('chat-hud:close', async (event) => {
    assertTopFrame(event);
    assertMainOrHudSender(event);
    return closeHud();
  });

  ipcMain.handle('chat-hud:retarget', async (event, identity) => {
    assertTopFrame(event);
    assertHudSender(event);
    return open(identity);
  });

  ipcMain.handle('chat-hud:ready', async (event, identity) => {
    assertTopFrame(event);
    assertHudSender(event);
    markReady(identity);
    return status();
  });

  ipcMain.handle('chat-hud:set-ignore-mouse', async (event, ignore) => {
    assertTopFrame(event);
    assertHudSender(event);
    if (hudWindow && !hudWindow.isDestroyed()) {
      hudWindow.setIgnoreMouseEvents(!!ignore, { forward: true });
    }
    return true;
  });

  ipcMain.handle('chat-hud:move-by', async (event, delta) => {
    assertTopFrame(event);
    assertHudSender(event);
    if (!hudWindow || hudWindow.isDestroyed()) return status();
    const dx = isFiniteNumber(delta?.x) ? Math.max(-4000, Math.min(4000, delta.x)) : 0;
    const dy = isFiniteNumber(delta?.y) ? Math.max(-4000, Math.min(4000, delta.y)) : 0;
    const bounds = hudWindow.getBounds();
    hudWindow.setBounds({ ...bounds, x: Math.round(bounds.x + dx), y: Math.round(bounds.y + dy) });
    return status();
  });

  return {
    status,
    open,
    close: closeHud,
    isMainWindowHiddenForHud: () => hidMainWindowForHud,
    // Screen-capture and input arbitration (03-target-architecture.md §9),
    // called directly by electron/computer-control-main.js — same process,
    // no IPC round trip, and no new authority reaches the HUD's own preload.
    prepareCapture,
    restoreCapture,
    beginClickArbitration,
    endClickArbitration,
    dispose(options) {
      const isQuit = !!options?.isQuit;
      for (const channel of ['chat-hud:status', 'chat-hud:open', 'chat-hud:close', 'chat-hud:retarget', 'chat-hud:ready', 'chat-hud:set-ignore-mouse', 'chat-hud:move-by']) {
        ipcMain.removeHandler(channel);
      }
      clearReadyTimer();
      if (geometryTimer) {
        clearTimeout(geometryTimer);
        if (pendingGeometry) writeGeometryNow(pendingGeometry);
      }
      if (boundsTimer) clearTimeout(boundsTimer);
      if (isQuit) {
        // On quit, the window is destroyed without restoring the main window —
        // there is nothing left to show it to. Clear the flag *before*
        // destroying: `destroy()` fires 'closed' synchronously, whose handler
        // would otherwise call restoreMainWindowIfHidden() while `hudWindow`
        // still equals this window.
        hidMainWindowForHud = false;
        if (hudWindow && !hudWindow.isDestroyed()) hudWindow.destroy();
        hudWindow = null;
        currentTarget = null;
      } else {
        destroyHudWindow();
      }
    },
  };
}

module.exports = { createChatHudController };

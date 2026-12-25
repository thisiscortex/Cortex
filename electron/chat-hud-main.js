'use strict';

const path = require('path');
const fsDefault = require('fs');
const {
  buildChatHudUrl,
  isSameOriginAsApp,
  isSameProvider,
} = require('./chat-hud-url');
const { createJarvisHudWindow } = require('./jarvis-hud-window');
const { LINUX_CURSOR_POLL_INTERVAL_MS, createCursorChangeTracker } = require('./chat-hud-cursor');
const { resolveClickArbitration, resolveCaptureExclusion } = require('./chat-hud-bounds');
const { revealCuaDriverPermission } = require('./cua-driver-permissions');

const DEFAULT_BOUNDS = { width: 620, height: 320 };
const JARVIS_BOUNDS = { width: 460, height: 216 };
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
const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The HUD's own conversation: a ChatGPT conversation id. */
function validConversation(value) {
  if (!value || typeof value.id !== 'string' || !CONVERSATION_ID.test(value.id)) return null;
  const title = typeof value.title === 'string' ? value.title.slice(0, 200) : '';
  return { source: 'chatgpt', id: value.id, title };
}

/** The chat that started Jarvis by voice, which gets the transcript when Jarvis closes. */
function validReturnTo(value) {
  if (!['codex', 'claude'].includes(value?.provider) || typeof value.sessionId !== 'string' || !CONVERSATION_ID.test(value.sessionId)) return null;
  if (typeof value.slug !== 'string' || !value.slug || value.slug.length > 512) return null;
  const title = typeof value.title === 'string' ? value.title.slice(0, 200) : '';
  return { provider: value.provider, slug: value.slug, sessionId: value.sessionId, title };
}

function transcriptMessages(value) {
  return (Array.isArray(value?.messages) ? value.messages : [])
    .filter((item) => ['user', 'assistant'].includes(item?.role) && typeof item.text === 'string' && item.text)
    .slice(-200)
    .map((item) => ({ role: item.role, text: item.text.slice(0, 20_000) }));
}

function transcriptActions(value) {
  return (Array.isArray(value?.actions) ? value.actions : [])
    .filter((line) => typeof line === 'string' && line)
    .slice(-200)
    .map((line) => line.slice(0, 300));
}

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
  getJarvisConversation = async () => null,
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
  // Injected for testability (DI, matching this file's other collaborators).
  // Defaults to the real @trycua/cua-driver-backed implementation.
  requestPermission = revealCuaDriverPermission,
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || typeof getAppUrl !== 'function' || typeof getMainWindow !== 'function') {
    throw new Error('Chat HUD controller requires Electron window, IPC, app URL, and main-window services.');
  }

  let hudWindow = null;
  let currentTarget = null;
  let pendingAttentionKind = null;
  let hidMainWindowForHud = false;
  let readyTimer = null;
  let geometryTimer = null;
  let pendingGeometry = null;
  const jarvisWindow = createJarvisHudWindow({
    screen,
    minBounds: MIN_BOUNDS,
    getWindow: () => (hudWindow && !hudWindow.isDestroyed() && currentTarget?.jarvis === true ? hudWindow : null),
  });

  // The Jarvis HUD is a smaller window than the chat HUD, so each remembers its own place.
  const geometryFiles = userDataDir
    ? { chat: path.join(userDataDir, 'chat-hud-state.json'), jarvis: path.join(userDataDir, 'jarvis-hud-state.json') }
    : null;
  let geometryPath = geometryFiles?.chat ?? null;
  let currentKindIsJarvis = false;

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
    if (jarvisWindow.isCollapsed()) return; // The dot is not a place to reopen at.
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
    let display = null;
    if (screen) {
      const point = screen.getCursorScreenPoint?.() || { x: 0, y: 0 };
      display = screen.getDisplayNearestPoint?.(point) || screen.getPrimaryDisplay?.();
    }
    if (saved && screen) {
      // Jarvis is summoned from wherever the user is: a position saved on
      // another screen would open it out of sight.
      const displays = currentKindIsJarvis && display ? [display] : screen.getAllDisplays?.() || [];
      if (displays.some((d) => intersectsDisplay(saved, d.bounds))) return saved;
    }
    // Center above the bottom of the display nearest the cursor.
    const bounds = display?.workArea || { x: 0, y: 0, width: 1280, height: 800 };
    const size = currentKindIsJarvis ? JARVIS_BOUNDS : DEFAULT_BOUNDS;
    const width = size.width;
    const height = size.height;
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

  // This controller deliberately performs NO Dock manipulation at all. Cortex
  // is an ordinary Dock app and its tile must look exactly the same with the
  // HUD open as during normal use.
  //
  // There used to be a `pinDockVisible()` here calling `app.dock.show()` at
  // every step of the hide/show cycle, to repair a tile that was "observed"
  // being dropped once hideMainWindowForHud() hid the only ordinary window.
  // The tile was indeed dropped, but not by macOS or by hiding a window — by
  // this controller's own `setVisibleOnAllWorkspaces` call, which transforms
  // the process to UIElementApplication unless told not to (see the
  // `skipTransformProcessType` comment in `open`). `app.dock.show()` was
  // treating that symptom, and treating it badly: each call makes AppKit
  // re-create the tile, which is what rendered it a few pixels wide.
  //
  // With the transform skipped the tile is never disturbed, so there is
  // nothing to pin — and re-adding a "harmless" show() here would reintroduce
  // the undersized tile.

  async function restoreMainWindowIfHidden() {
    if (!hidMainWindowForHud) return;
    hidMainWindowForHud = false;
    attachedViewCoordinator?.restoreAll?.();
    const win = getMainWindow?.();
    if (win && !win.isDestroyed()) {
      win.show();
    }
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
    jarvisWindow.reset();
    if (hudWindow && !hudWindow.isDestroyed()) hudWindow.destroy();
    hudWindow = null;
    currentTarget = null;
    pendingAttentionKind = null;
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
        pendingAttentionKind = null;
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

    const jarvis = identity?.jarvis === true;
    if (hudWindow && !hudWindow.isDestroyed()) {
      const sameProvider = isSameProvider(currentTarget, identity);
      const alreadyJarvis = jarvis && currentTarget?.jarvis === true;
      currentTarget = identity;
      pendingAttentionKind = null;
      if (hudWindow.isMinimized()) hudWindow.restore();
      hudWindow.show();
      hudWindow.focus();
      if (alreadyJarvis) {
        // Nothing to navigate: the Jarvis HUD has no target.
      } else if (sameProvider) {
        hudWindow.webContents.send('chat-hud:goto', identity);
      } else {
        clearReadyTimer();
        await hudWindow.loadURL(url);
      }
      notifyChanged();
      return status();
    }

    currentKindIsJarvis = jarvis;
    if (geometryFiles) geometryPath = jarvis ? geometryFiles.jarvis : geometryFiles.chat;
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
    pendingAttentionKind = null;

    if (process.platform === 'darwin') {
      try {
        win.setAlwaysOnTop(true, 'floating');
        // `skipTransformProcessType: true` is load-bearing, not a tweak.
        // By default Electron's setVisibleOnAllWorkspaces transforms the
        // process type to UIElementApplication — which is precisely how an app
        // asks macOS to remove its Dock tile. Cortex is an ordinary Dock app,
        // so merely creating the HUD dropped the tile (measurably: with the
        // default, app.dock.isVisible() flips to false on this very call, with
        // the main window still on screen), and the tile then came back
        // undersized or not at all. Skipping the transform keeps the process a
        // regular foreground app, so the Dock tile is exactly what it is
        // during ordinary use; the all-workspaces/fullscreen collection
        // behaviour this call exists for still applies.
        win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      } catch {
        // Best-effort: fall back to the ordinary always-on-top level set above.
      }
    }

    wireWindowEvents(win);
    publishBoundsChanged(win.getBounds(), false); // created hidden (show: false above); markReady()/show() publishes visible=true.

    // The chat HUD steps the workspace aside. Jarvis is about whatever is on screen,
    // the workspace included, so it leaves every window where it is.
    if (jarvis) await restoreMainWindowIfHidden();
    else await hideMainWindowForHud();

    clearReadyTimer();
    readyTimer = setTimeout(() => {
      readyTimer = null;
      if (hudWindow === win && !win.isDestroyed() && !win.isVisible()) {
        // The renderer never signaled ready — fail closed rather than leave an
        // invisible always-on-top window the user cannot see or dismiss.
        console.warn('[chat-hud] the HUD never became ready; closing it');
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

  // A closed enum, not an arbitrary URL opener: the HUD's computer-use icon
  // (Stage E R2.3) needs to send the user to grant CuaDriver's own macOS
  // Accessibility/Screen Recording permissions for the embedded cua-driver,
  // which now runs as Cortex's own child (electron/cua-driver-main.js) and so
  // has no separate identity of its own -- these are Cortex's own grants.
  async function revealSetup(target) {
    if (target !== 'accessibility' && target !== 'screen-recording') return false;
    if (typeof shell?.openExternal !== 'function') return false;
    return requestPermission(target, (url) => shell.openExternal(url));
  }

  ipcMain.handle('chat-hud:status', () => status());

  ipcMain.handle('chat-hud:open', async (event, identity) => {
    assertTopFrame(event);
    assertMainWindowSender(event);
    return open(identity);
  });

  // Set while a Jarvis HUD that a chat opened by voice is up.
  let jarvisReturn = null;
  // The Computer backend of the chat voice Jarvis Live asked to carry on as (Turbo or normal); acted on once its HUD closes.
  let switchRequested = null;

  ipcMain.handle('chat-hud:open-jarvis-live', async (event, returnTo) => {
    assertTopFrame(event);
    assertMainWindowSender(event);
    jarvisReturn = validReturnTo(returnTo);
    switchRequested = null;
    const running = !!hudWindow && !hudWindow.isDestroyed() && currentTarget?.jarvis === true;
    const result = await open({ jarvis: true });
    // A new HUD starts its own call; one already on screen has to be asked.
    if (running) {
      jarvisWindow.setCollapsed(false);
      hudWindow.webContents.send('chat-hud:jarvis-start');
    }
    return result;
  });

  /** Hands what was said back to the chat whose voice opened Jarvis. A HUD opened any other way just closes. */
  function returnTranscript(value) {
    const returnTo = jarvisReturn;
    jarvisReturn = null;
    const conversation = validConversation(value);
    const win = getMainWindow?.();
    if (!returnTo || !conversation || !win || win.isDestroyed()) return;
    if (win.isMinimized?.()) win.restore?.();
    win.show();
    win.focus?.();
    const messages = transcriptMessages(value);
    const actions = transcriptActions(value);
    if (messages.length || actions.length) win.webContents.send('chat-hud:jarvis-transcript', { returnTo, conversation, messages, actions });
  }

  /** The chat voice starts in the chat that opened Jarvis, or in a new one. */
  function handoffVoice(value) {
    const returnTo = jarvisReturn;
    const backend = switchRequested;
    jarvisReturn = null;
    switchRequested = null;
    const win = getMainWindow?.();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized?.()) win.restore?.();
    win.show();
    win.focus?.();
    win.webContents.send('chat-hud:jarvis-turbo', { returnTo, backend, messages: transcriptMessages(value), actions: transcriptActions(value) });
  }

  function requestSwitch(backend) {
    const running = !!hudWindow && !hudWindow.isDestroyed() && currentTarget?.jarvis === true;
    switchRequested = running ? backend : null;
    return running;
  }

  /** A line of the running conversation, for the chat whose voice opened Jarvis. */
  function addTranscriptLine(line) {
    const win = getMainWindow?.();
    if (!jarvisReturn || !win || win.isDestroyed()) return;
    const [said] = transcriptMessages({ messages: [line] });
    if (!said || typeof line.id !== 'string' || !line.id) return;
    win.webContents.send('chat-hud:jarvis-line', { returnTo: jarvisReturn, line: { id: line.id.slice(0, 150), ...said } });
  }

  ipcMain.handle('chat-hud:close', async (event, options) => {
    assertTopFrame(event);
    assertMainOrHudSender(event);
    const fromHud = !!hudWindow && !hudWindow.isDestroyed() && event.sender.id === hudWindow.webContents.id;
    const wasJarvis = currentTarget?.jarvis === true;
    const result = await closeHud();
    if (fromHud && wasJarvis) {
      if (switchRequested) handoffVoice(options?.openConversation);
      else returnTranscript(options?.openConversation);
    }
    return result;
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
    if (identity?.jarvis === true) jarvisWindow.syncAnchor();
    return status();
  });
  ipcMain.handle('chat-hud:attention', async (event, pendingKind) => {
    assertTopFrame(event);
    assertHudSender(event);
    pendingAttentionKind = pendingKind === 'approval' || pendingKind === 'question' ? pendingKind : null;
    return true;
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

  ipcMain.handle('chat-hud:set-collapsed', async (event, collapsed) => {
    assertTopFrame(event);
    assertHudSender(event);
    return jarvisWindow.setCollapsed(collapsed === true);
  });

  ipcMain.handle('chat-hud:reveal-setup', async (event, target) => {
    assertTopFrame(event);
    assertHudSender(event);
    return revealSetup(target);
  });

  return {
    status,
    addTranscriptLine,
    broadcast: (channel, payload) => { if (hudWindow && !hudWindow.isDestroyed()) hudWindow.webContents.send(channel, payload); },
    ownsWebContents: (contents) => !!hudWindow && !hudWindow.isDestroyed() && hudWindow.webContents === contents,
    /** The live HUD renderer, for the media permission policy (the HUD starts Jarvis voice). */
    getWebContents: () => (hudWindow && !hudWindow.isDestroyed() ? hudWindow.webContents : null),
    focusDraftOwner(contents, key, kind) {
      if (!hudWindow || hudWindow.isDestroyed() || hudWindow.webContents !== contents
        || !currentTarget?.draft || key !== `hud:${currentTarget.provider}`) return false;
      hudWindow.show(); hudWindow.focus();
      hudWindow.webContents.send('task-notifications:focus-attention', kind);
      return true;
    },
    focusAttention(target, kind) {
      if (!hudWindow || hudWindow.isDestroyed() || currentTarget?.draft
        || target.provider !== currentTarget?.provider || target.slug !== currentTarget?.slug || target.sessionId !== currentTarget?.sessionId) return false;
      hudWindow.show(); hudWindow.focus();
      hudWindow.webContents.send('task-notifications:focus-attention', kind);
      return true;
    },
    isFocused: () => !!hudWindow && !hudWindow.isDestroyed() && hudWindow.isFocused?.() === true,
    focusedAttention: () => {
      if (!hudWindow || hudWindow.isDestroyed() || hudWindow.isFocused?.() !== true) return null;
      if (!currentTarget || !currentTarget.slug || !currentTarget.sessionId) return { chatFocused: true, surface: 'hud', activation: null, pendingKind: null };
      return {
        chatFocused: true,
        surface: 'hud',
        activation: { type: 'durable', provider: currentTarget.provider, slug: currentTarget.slug, sessionId: currentTarget.sessionId },
        pendingKind: pendingAttentionKind,
      };
    },
    open,
    close: closeHud,
    setJarvisCollapsed: (collapsed) => jarvisWindow.setCollapsed(collapsed),
    raiseJarvis: () => jarvisWindow.raise(),
    requestJarvisTurbo: () => requestSwitch('skydive-reverse'),
    requestJarvisNormal: () => requestSwitch('cua'),
    moveJarvis: (position, screenNumber) => jarvisWindow.moveTo(position, screenNumber),
    isMainWindowHiddenForHud: () => hidMainWindowForHud,
    // Screen-capture and input arbitration (03-target-architecture.md §9),
    // called directly by electron/computer-control-main.js — same process,
    // no IPC round trip, and no new authority reaches the HUD's own preload.
    prepareCapture,
    /** The Jarvis HUD's shortcut: opens from anywhere, closes if already open. */
    async toggleJarvis() {
      if (hudWindow && !hudWindow.isDestroyed() && currentTarget?.jarvis === true) {
        const result = await closeHud();
        returnTranscript(await getJarvisConversation().catch(() => null));
        return result;
      }
      // Opened by the shortcut, so no chat is waiting for the transcript.
      jarvisReturn = null;
      switchRequested = null;
      return open({ jarvis: true });
    },
    restoreCapture,
    beginClickArbitration,
    endClickArbitration,
    dispose(options) {
      const isQuit = !!options?.isQuit;
      for (const channel of ['chat-hud:status', 'chat-hud:open', 'chat-hud:close', 'chat-hud:retarget', 'chat-hud:ready', 'chat-hud:attention', 'chat-hud:set-ignore-mouse', 'chat-hud:move-by', 'chat-hud:set-collapsed', 'chat-hud:reveal-setup', 'chat-hud:open-jarvis-live']) {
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

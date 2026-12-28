// macOS Accessibility / Screen Recording onboarding: a small "Cortex works with
// macOS" window plus a floating helper the user drags Cortex.app from, straight
// into the list in System Settings. macOS has no API to grant either permission,
// so the drag (or the pane's own switch) is the grant.

'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

const TARGETS = ['accessibility', 'screen-recording'];
const SETTINGS_URLS = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  'screen-recording': 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
};
const SYSTEM_SETTINGS_APP = '/System/Applications/System Settings.app';
const POLL_MS = 1000;
const MAIN_SIZE = { width: 600, height: 600 };
const HELPER_SIZE = { width: 520, height: 150 };

/** The `.app` directory macOS records the grant against, or null. */
function appBundlePath(exePath) {
  const bundle = path.resolve(exePath, '..', '..', '..');
  return bundle.endsWith('.app') ? bundle : null;
}

function createPermissionFlow({
  app,
  BrowserWindow,
  ipcMain,
  screen,
  shell,
  systemPreferences,
  nativeImage,
  appLocale,
  platform = process.platform,
}) {
  let mainWin = null;
  let helperWin = null;
  let active = null;
  let poll = null;
  const icons = { app: null, settings: null };

  const alive = (win) => !!win && !win.isDestroyed();

  function grants() {
    return {
      accessibility: systemPreferences.isTrustedAccessibilityClient(false) === true,
      'screen-recording': systemPreferences.getMediaAccessStatus('screen') === 'granted',
    };
  }

  function state() {
    const keys = [
      'title', 'subtitle', 'accessibility', 'accessibilityDetail', 'screenRecording',
      'screenRecordingDetail', 'allow', 'allowed', 'waiting', 'back', 'continue',
      'relaunchHint', 'relaunch', 'dragAccessibility', 'dragScreenRecording', 'close',
    ];
    const text = {};
    for (const key of keys) {
      text[key] = appLocale.t(`permFlow${key[0].toUpperCase()}${key.slice(1)}`, { app: app.getName() });
    }
    return {
      appName: app.getName(),
      appIcon: icons.app?.toDataURL() ?? null,
      settingsIcon: icons.settings?.toDataURL() ?? null,
      // A dev run cannot relaunch itself back into the dev scripts.
      canRelaunch: app.isPackaged === true,
      grants: grants(),
      active,
      text,
    };
  }

  function broadcast() {
    const next = state();
    for (const win of [mainWin, helperWin]) {
      if (alive(win)) win.webContents.send('permission-flow:state', next);
    }
  }

  function closeHelper() {
    const win = helperWin;
    helperWin = null;
    if (alive(win)) win.destroy();
  }

  function dispose() {
    if (poll) clearInterval(poll);
    poll = null;
    active = null;
    closeHelper();
    const win = mainWin;
    mainWin = null;
    if (alive(win)) win.destroy();
  }

  function tick() {
    if (active && grants()[active]) {
      active = null;
      closeHelper();
      if (!alive(mainWin)) return dispose();
      mainWin.show();
      mainWin.focus();
    }
    broadcast();
  }

  async function loadIcons() {
    const load = async (file) => {
      try {
        // Quick Look renders the bundle's real artwork; getFileIcon can return
        // the generic placeholder for an .app.
        const icon = await nativeImage.createThumbnailFromPath(file, { width: 128, height: 128 });
        return icon.isEmpty() ? null : icon.resize({ width: 64, height: 64, quality: 'best' });
      } catch {
        return null;
      }
    };
    const bundle = appBundlePath(app.getPath('exe'));
    icons.app ??= bundle ? await load(bundle) : null;
    icons.settings ??= await load(SYSTEM_SETTINGS_APP);
  }

  function createWindow(view, options) {
    const win = new BrowserWindow({
      ...options,
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: path.join(__dirname, 'permission-flow-preload.js'),
      },
    });
    const page = path.join(__dirname, 'permission-flow.html');
    const pageUrl = pathToFileURL(page).href;
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // A file dropped back onto our own window must not navigate it away.
    win.webContents.on('will-navigate', (event, url) => {
      if (url.split('#')[0] !== pageUrl) event.preventDefault();
    });
    win.loadFile(page, { hash: view }).catch((error) => {
      console.error('[permission-flow] failed to load', error);
    });
    return win;
  }

  function openMainWindow() {
    if (alive(mainWin)) {
      mainWin.show();
      mainWin.focus();
      return;
    }
    mainWin = createWindow('main', { ...MAIN_SIZE, titleBarStyle: 'hiddenInset', center: true });
    mainWin.once('ready-to-show', () => mainWin?.show());
    mainWin.on('closed', () => {
      mainWin = null;
      dispose();
    });
  }

  function openHelper() {
    if (alive(helperWin)) {
      helperWin.showInactive();
      return;
    }
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    helperWin = createWindow('helper', {
      ...HELPER_SIZE,
      x: Math.round(workArea.x + (workArea.width - HELPER_SIZE.width) / 2),
      y: Math.round(workArea.y + workArea.height - HELPER_SIZE.height - 24),
      // A panel floats over System Settings without activating Cortex.
      type: 'panel',
      // It must never take the keyboard: macOS asks for the password in
      // System Settings right after the drop.
      focusable: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      acceptFirstMouse: true,
    });
    helperWin.setAlwaysOnTop(true, 'floating');
    helperWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    helperWin.once('ready-to-show', () => helperWin?.showInactive());
    helperWin.on('closed', () => { helperWin = null; });
  }

  async function begin(target, helperOnly = false) {
    if (!TARGETS.includes(target) || grants()[target]) return broadcast();
    active = target;
    broadcast();
    await shell.openExternal(SETTINGS_URLS[target]);
    // The window may have been closed while System Settings was opening.
    if (active === target && (helperOnly || alive(mainWin))) openHelper();
    broadcast();
  }

  function cancel() {
    active = null;
    closeHelper();
    // Helper-only runs have no window to go back to.
    if (!alive(mainWin)) return dispose();
    mainWin.show();
    broadcast();
  }

  /**
   * Opens the flow, going straight to `target` when one is given. With
   * `helperOnly`, a caller that has its own setup screen gets just System
   * Settings and the drag helper. Resolves true when the permission is already
   * granted or the user has been shown the way.
   */
  async function show(target, { helperOnly = false } = {}) {
    if (platform !== 'darwin') return false;
    if (target !== undefined && !TARGETS.includes(target)) return false;
    const current = grants();
    if (target ? current[target] : TARGETS.every((key) => current[key])) return true;
    await loadIcons();
    const solo = helperOnly && !!target && !alive(mainWin);
    if (!solo) openMainWindow();
    poll ??= setInterval(tick, POLL_MS);
    if (target) await begin(target, solo);
    return true;
  }

  const fromOwnWindow = (event) => [mainWin, helperWin]
    .some((win) => alive(win) && win.webContents === event.sender);

  ipcMain.handle('permission-flow:get-state', (event) => (fromOwnWindow(event) ? state() : null));
  ipcMain.handle('permission-flow:allow', async (event, target) => {
    if (fromOwnWindow(event)) await begin(target);
  });
  ipcMain.handle('permission-flow:back', (event) => {
    if (!fromOwnWindow(event)) return;
    if (active) cancel();
    else dispose();
  });
  ipcMain.handle('permission-flow:done', (event) => {
    if (fromOwnWindow(event)) dispose();
  });
  ipcMain.handle('permission-flow:relaunch', (event) => {
    if (!fromOwnWindow(event) || !app.isPackaged) return;
    app.relaunch();
    app.quit();
  });
  // `startDrag` must run synchronously inside the drag gesture, hence the
  // pre-loaded icon.
  ipcMain.on('permission-flow:drag', (event) => {
    if (!fromOwnWindow(event)) return;
    const bundle = appBundlePath(app.getPath('exe'));
    // startDrag throws on a missing icon.
    if (bundle && icons.app) event.sender.startDrag({ file: bundle, icon: icons.app });
  });

  return { show, dispose };
}

module.exports = { createPermissionFlow, appBundlePath, SETTINGS_URLS };

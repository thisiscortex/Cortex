'use strict';

const appLocale = require('./app-locale');
const path = require('path');
const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');
const { isExactTrustedTopFrame } = require('./local-concierge-call-audio-assets');
const { parseChatPopupUrl } = require('./chat-popup-url');

function createAppSurfaceController({
  shell,
  openLink = (url) => shell?.openExternal(url),
  BrowserWindow,
  ipcMain,
  dialog,
  getAppUrl,
  getMainWindow,
  isChatPopupSender = () => false,
  surfaceOpeners = {},
  productName = 'Cortex',
  requireSubscription = requireActiveAppStoreSubscription,
  appendInstallLog = () => {},
  reportAppEvent = () => {},
}) {
  const windows = new Map();
  const senderBindings = new Map();
  const pickerOpen = new Set();

  const assertMainSender = (event) => {
    const main = getMainWindow?.();
    if (!main || main.isDestroyed() || event.sender.id !== main.webContents.id) {
      throw Object.assign(new Error(`App surfaces can only be opened from ${productName}.`), { code: 'APP_SURFACE_FORBIDDEN' });
    }
  };

  const resolveSurface = async (appId, surface) => {
    const response = await fetch(new URL(`/api/appstore/apps/${encodeURIComponent(appId)}/surface`, getAppUrl()), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body.url !== 'string') {
      throw Object.assign(new Error(body.error || 'The app surface is unavailable.'), { code: body.code || 'APP_SURFACE_UNAVAILABLE' });
    }
    return body;
  };

  // Host-observed failures of an app's own window. Only host-owned facts are
  // reported (app id, installed version, which surface, crash reason/code);
  // never the page URL, its port, its title or anything the page produced.
  const observeAppWindow = (window, { appId, version, surface }) => {
    const report = (metadata) => {
      try {
        reportAppEvent({ app_id: appId, app_version: version, surface, ...metadata });
      } catch { /* Reporting must never affect the app window. */ }
    };
    const contents = window.webContents;
    contents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit' || contents.isDestroyed()) return;
      report({ operation: 'process_crash', reason: details.reason === 'oom' ? 'oom'
        : details.reason === 'launch-failed' ? 'launch-failed'
          : details.reason === 'integrity-failure' ? 'integrity-failure'
            : details.reason === 'killed' ? 'killed' : 'crashed' });
    });
    contents.on('unresponsive', () => report({ operation: 'unresponsive' }));
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      // -3 is an aborted navigation (a reload or a newer navigation won).
      if (isMainFrame && code !== -3) report({ operation: 'load', exit_code: code });
    });
  };

  // Signs the window's session in before a settings page that requires it. A
  // failure is left to the page itself to report.
  const startSession = async (window, resolved) => {
    if (typeof resolved.sessionUrl !== 'string') return;
    await window.webContents.session.fetch(resolved.sessionUrl, { credentials: 'include' }).catch(() => {});
  };

  const openSurface = async (appId, surface) => {
    await requireSubscription(getAppUrl, undefined, appId);
    const key = `${appId}:${surface}`;
    const existing = windows.get(key);
    if (existing && !existing.isDestroyed()) {
      // An app update replaces its loopback service while preserving the
      // surface URL. A cached Settings window would otherwise keep the old
      // document (including a prior error page) forever because the former
      // fast path returned before resolving the surface again. Settings are
      // configuration pages, so reopening them intentionally refreshes their
      // current app-owned document. Window surfaces and file previews retain
      // their existing no-reload behaviour.
      if (surface === 'settings') {
        const resolved = await resolveSurface(appId, surface);
        existing.setTitle(resolved.title);
        await startSession(existing, resolved);
        await existing.loadURL(resolved.url);
      }
      if (existing.isMinimized()) existing.restore();
      existing.show(); existing.focus();
      return { open: true };
    }
    const resolved = await resolveSurface(appId, surface);
    const delegated = Object.prototype.hasOwnProperty.call(surfaceOpeners, appId)
      ? surfaceOpeners[appId]
      : null;
    if (surface === 'window' && typeof delegated === 'function') {
      return delegated({ appId, surface, resolved });
    }
    const origin = new URL(resolved.url).origin;
    const window = new BrowserWindow({
      width: surface === 'settings' ? 1000 : 1440,
      height: surface === 'settings' ? 800 : 900,
      minWidth: 650, minHeight: 560, title: resolved.title, show: false,
      autoHideMenuBar: true, backgroundColor: '#101113',
      webPreferences: {
        preload: path.join(__dirname, 'app-surface-preload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false,
      },
    });
    windows.set(key, window);
    const senderId = window.webContents.id;
    senderBindings.set(senderId, {
      appId, permissions: new Set(Array.isArray(resolved.permissions) ? resolved.permissions : []), window,
    });
    observeAppWindow(window, { appId, version: resolved.version, surface: surface === 'settings' ? 'app-settings' : 'app-window' });
    window.setMenu(null);
    // No app opens windows of its own; an https link opens in the Internal Browser.
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//i.test(url)) void openLink(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      try { if (new URL(url).origin === origin) return; } catch {}
      event.preventDefault();
    });
    window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.show(); window.focus(); } });
    window.on('closed', () => {
      windows.delete(key);
      senderBindings.delete(senderId);
      pickerOpen.delete(senderId);
    });
    await startSession(window, resolved);
    await window.loadURL(resolved.url);
    return { open: true };
  };

  const resolveFilePreview = async (rawPath) => {
    const response = await fetch(new URL('/api/file-preview/open', getAppUrl()), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: rawPath }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body.url !== 'string' || typeof body.appId !== 'string') {
      throw Object.assign(new Error(body.error || 'The preview is unavailable.'), { code: body.code || 'FILE_PREVIEW_UNAVAILABLE' });
    }
    return body;
  };

  // A window title carries a filename, which is model-generated text. Strip
  // anything that could rewrite a line and bound the length.
  const previewTitle = (documentPath, suffix) => {
    const base = path.basename(typeof documentPath === 'string' ? documentPath : '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(0, 80);
    return base ? `${base} — ${suffix}` : suffix;
  };

  /**
   * Open (or retarget) the document preview window.
   *
   * Resolve ALWAYS comes first, unlike `openSurface`, which refocuses its cached
   * window before resolving. That early return is right for "the app's one
   * window" and fatally wrong here: clicking document B would silently refocus
   * document A. The three cases below are the whole behaviour.
   */
  const openFilePreview = async (rawPath) => {
    const resolved = await resolveFilePreview(rawPath);
    await requireSubscription(getAppUrl, undefined, resolved.appId);
    const key = `${resolved.appId}:file-preview`;
    const existing = windows.get(key);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show(); existing.focus();
      existing.setTitle(previewTitle(resolved.path, resolved.title));
      // Same URL: show and focus, and NOTHING else. A reload here would tear
      // down the live update stream this whole feature exists to provide.
      if (existing.webContents.getURL() === resolved.url) return { open: true, appId: resolved.appId };
      // Different document on the same origin, so the will-navigate lock below
      // passes unchanged.
      await existing.loadURL(resolved.url);
      return { open: true, appId: resolved.appId };
    }

    const origin = new URL(resolved.url).origin;
    const title = previewTitle(resolved.path, resolved.title);
    const window = new BrowserWindow({
      width: 1200, height: 900, minWidth: 650, minHeight: 560, title, show: false,
      autoHideMenuBar: true, backgroundColor: '#101113',
      webPreferences: {
        preload: path.join(__dirname, 'app-surface-preload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false,
      },
    });
    windows.set(key, window);
    const senderId = window.webContents.id;
    senderBindings.set(senderId, {
      appId: resolved.appId, permissions: new Set(Array.isArray(resolved.permissions) ? resolved.permissions : []), window,
    });
    observeAppWindow(window, { appId: resolved.appId, version: resolved.version, surface: 'app-file-preview' });
    window.setMenu(null);
    // The page renders a document whose author is not the app author. It must
    // not be able to rewrite the window title to claim a different file.
    window.on('page-title-updated', (event) => {
      event.preventDefault();
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
      try { if (new URL(url).origin === origin) return; } catch {}
      event.preventDefault();
    });
    window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.show(); window.focus(); } });
    window.on('closed', () => {
      windows.delete(key);
      senderBindings.delete(senderId);
      pickerOpen.delete(senderId);
    });
    await window.loadURL(resolved.url);
    return { open: true, appId: resolved.appId };
  };

  const openFilePreviewWithLog = async (rawPath) => {
    let appId = null;
    try {
      const result = await openFilePreview(rawPath);
      appId = result.appId;
      appendInstallLog(appId, 'open', 'file-preview succeeded');
      return { open: result.open };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The preview could not open.';
      // Resolution failure has no app id yet — there is nothing to log against,
      // and the error still reaches the renderer.
      if (appId) appendInstallLog(appId, 'open', `file-preview failed: ${message}`);
      throw error;
    }
  };

  const openSurfaceWithLog = async (appId, surface) => {
    try {
      const result = await openSurface(appId, surface);
      appendInstallLog(appId, 'open', `${surface} succeeded`);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The app surface could not open.';
      appendInstallLog(appId, 'open', `${surface} failed: ${message}`);
      throw error;
    }
  };

  ipcMain.handle('appstore-app:open-surface', async (event, input) => {
    assertMainSender(event);
    if (!input || typeof input.appId !== 'string' || !['window', 'settings'].includes(input.surface)) {
      throw new Error('Invalid app surface request.');
    }
    return openSurfaceWithLog(input.appId, input.surface);
  });
  ipcMain.handle('appstore-app:open-bound-surface', async (event, input) => {
    const binding = senderBindings.get(event.sender.id);
    if (!binding || !input || !['window', 'settings'].includes(input.surface)) return null;
    return openSurfaceWithLog(binding.appId, input.surface);
  });
  /**
   * Trusted workspace/chat-popup top frames only, and deliberately without an
   * `appstore-app:open-bound-file-preview` twin and without a `HOST_METHODS`
   * entry. An app-facing entry point would be a filesystem read oracle — probe
   * a path, read the error code — and a way to make core feed one app's
   * documents to another. Only Cortex's own transcript opens previews.
   */
  ipcMain.handle('appstore-app:open-file-preview', async (event, input) => {
    let trusted = isExactTrustedTopFrame(event, getMainWindow?.(), getAppUrl());
    if (!trusted && event.senderFrame && event.senderFrame === event.sender?.mainFrame && isChatPopupSender(event)) {
      try {
        const actual = new URL(event.senderFrame.url);
        const expected = new URL(getAppUrl());
        trusted = actual.origin === expected.origin && actual.pathname === expected.pathname && !!parseChatPopupUrl(actual.href);
      } catch { /* The registered popup must still display the trusted app document. */ }
    }
    if (!trusted) throw new Error(`App surfaces can only be opened from ${productName}.`);
    if (!input || typeof input.path !== 'string') throw new Error('Invalid file preview request.');
    return openFilePreviewWithLog(input.path);
  });
  ipcMain.handle('appstore-app:pick-directory', async (event, options) => {
    const binding = senderBindings.get(event.sender.id);
    if (!binding || !binding.permissions.has('dialogs:pick-directory') || pickerOpen.has(event.sender.id)) return null;
    pickerOpen.add(event.sender.id);
    try {
      const result = await dialog.showOpenDialog(binding.window, {
        title: typeof options?.title === 'string' ? options.title : appLocale.t('dirChooseFolder'),
        buttonLabel: typeof options?.buttonLabel === 'string' ? options.buttonLabel : appLocale.t('dirChooseBtn'),
        properties: ['openDirectory'],
      });
      return result.canceled ? null : result.filePaths[0] || null;
    } finally { pickerOpen.delete(event.sender.id); }
  });

  return {
    dispose() {
      for (const channel of ['appstore-app:open-surface', 'appstore-app:open-bound-surface', 'appstore-app:open-file-preview', 'appstore-app:pick-directory']) ipcMain.removeHandler(channel);
      for (const window of windows.values()) if (!window.isDestroyed()) window.destroy();
      windows.clear(); senderBindings.clear(); pickerOpen.clear();
    },
  };
}

module.exports = { createAppSurfaceController };

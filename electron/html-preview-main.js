'use strict';

const path = require('path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const {
  captureHtmlPreviewSnapshot,
  resolveHtmlPreviewPath,
  responseForHtmlPreview,
  within,
} = require('./html-preview-snapshot');
const { createPreviewCliHost, snapshotUsesCli } = require('./html-preview-cli');

const HTML_PREVIEW_MEASURE_SCRIPT = `(()=>{
  document.body.style.transform='none';
  const candidates=[...document.body.querySelectorAll('*')].filter(element=>{
    const style=getComputedStyle(element),rect=element.getBoundingClientRect();
    if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0||rect.width<=0||rect.height<=0)return false;
    if(/^(A|BUTTON|INPUT|SELECT|TEXTAREA|IMG|SVG|CANVAS|VIDEO|TABLE|H[1-6]|P|LI)$/.test(element.tagName))return true;
    if([...element.childNodes].some(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim()))return true;
    const painted=(style.backgroundImage&&style.backgroundImage!=='none')
      ||(!['transparent','rgba(0, 0, 0, 0)'].includes(style.backgroundColor))
      ||['Top','Right','Bottom','Left'].some(side=>parseFloat(style['border'+side+'Width'])>0);
    return painted&&rect.width<innerWidth*.98;
  });
  const right=candidates.reduce((edge,element)=>Math.max(edge,element.getBoundingClientRect().right),0);
  const factor=Math.max(.5,Math.min(3,right>0?innerWidth/right:1));
  document.body.style.transformOrigin='0 0';
  document.body.style.transform='scale('+factor+')';
  return factor;
})()`;
function detectArchmapPath(rawCwd) {
  if (typeof rawCwd !== 'string' || !rawCwd.trim()) return null;
  try {
    const root = fs.realpathSync(path.resolve(rawCwd));
    if (!fs.statSync(root).isDirectory()) return null;
    const candidate = resolveHtmlPreviewPath(path.join(root, '.archmap', 'map.html'));
    return within(candidate, root) ? candidate : null;
  } catch {
    return null;
  }
}

function createHtmlPreviewController({ BrowserWindow, electronSession, ipcMain, shell, contentScheme = 'cortex-html-preview', getMainWindow, isChatPopupSender = () => false, cliScratchRoot, cliSdkEntry, cliLoadSdk, cliSettingsFile, cliComputer }) {
  if (typeof BrowserWindow !== 'function' || !electronSession || !ipcMain || typeof getMainWindow !== 'function') {
    throw new Error('HTML preview requires Electron window, IPC, and main-window services.');
  }

  const windows = new Map();
  const snapshots = new Map();
  const partition = `${contentScheme.replace(/[^a-z0-9-]/gi, '-')}-partition`;
  const isolated = electronSession.fromPartition(partition);
  let started = false;

  // A page that talks to window.miniAppCli gets the narrow CLI bridge (see
  // html-preview-cli.js); every other preview keeps no preload at all.
  const cliHost = createPreviewCliHost({
    ipcMain,
    scratchRoot: cliScratchRoot,
    sdkEntry: cliSdkEntry,
    loadSdk: cliLoadSdk,
    settingsFile: cliSettingsFile,
    computer: cliComputer,
    isPreviewSender: (event) => {
      const frame = event.senderFrame;
      if (frame && frame !== event.sender?.mainFrame) return false;
      for (const entry of windows.values()) {
        if (entry.window.isDestroyed() || !entry.cli || entry.window.webContents.id !== event.sender?.id) continue;
        return !frame || String(frame.url).startsWith(`${contentScheme}://${entry.id}/`);
      }
      return false;
    },
  });

  const assertMainWindowSender = (event) => {
    if (isChatPopupSender(event)) return;
    const mainWindow = getMainWindow();
    const trustedTopFrame = !event.senderFrame || event.senderFrame === event.sender?.mainFrame;
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id || !trustedTopFrame) {
      const error = new Error('HTML previews can only be opened from the Cortex workspace.');
      error.code = 'HTML_PREVIEW_UI_FORBIDDEN';
      throw error;
    }
  };

  const openExternal = (url) => {
    if (!/^https?:\/\//i.test(url)) return;
    try {
      const result = shell?.openExternal?.(url);
      if (result && typeof result.catch === 'function') {
        void result.catch((error) => {
          console.error('[Cortex] Could not open HTML preview link:', error?.message || error);
        });
      }
    } catch (error) {
      console.error('[Cortex] Could not open HTML preview link:', error?.message || error);
    }
  };

  const focusAndReload = (window) => {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    window.webContents.reload();
  };

  const open = async (rawPath) => {
    const snapshot = captureHtmlPreviewSnapshot(rawPath);
    const resolved = snapshot.source;
    const usesCli = snapshotUsesCli(snapshot);
    let existing = windows.get(resolved);
    // The preload is fixed when a window is created, so a page that started or
    // stopped using the CLI gets a fresh window instead of a reload.
    if (existing && !existing.window.isDestroyed() && existing.cli !== usesCli) {
      existing.window.destroy();
      existing = null;
    }
    if (existing && !existing.window.isDestroyed()) {
      snapshots.set(existing.id, snapshot);
      focusAndReload(existing.window);
      return { open: true, path: resolved, reused: true };
    }
    if (existing) windows.delete(resolved);

    const id = crypto.randomUUID();
    const previewUrl = `${contentScheme}://${id}/index.html`;
    const title = path.basename(resolved);
    const window = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 720,
      minHeight: 480,
      title,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#070d15',
      webPreferences: {
        // No preload, so model-generated HTML receives no Cortex or Node bridge
        // even when its own scripts run. The one exception is a page that uses
        // window.miniAppCli: it gets only that prompt-in, answer-out transport.
        ...(usesCli ? { preload: path.join(__dirname, 'html-preview-cli-preload.js') } : {}),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        // A dedicated in-memory partition prevents model-authored HTML from
        // inheriting browser cookies, cache, permissions or service workers.
        partition,
      },
    });
    snapshots.set(id, snapshot);
    const webContentsId = window.webContents.id;
    windows.set(resolved, { id, window, cli: usesCli });
    window.setMenu(null);
    // Keep layout responsive to the real viewport; pinch only moves Chromium's
    // visual viewport and therefore cannot trip a CSS breakpoint mid-gesture.
    window.webContents.setZoomMode('manual');
    const visualZoom = window.webContents.setVisualZoomLevelLimits(0.5, 3);
    if (visualZoom?.catch) {
      void visualZoom.catch((error) => {
        console.error('[Cortex] Could not enable HTML preview gesture zoom:', error?.message || error);
      });
    }
    let fitTimer = null;
    const fitToViewport = async () => {
      if (window.isDestroyed()) return;
      window.webContents.setZoomFactor(1);
      try {
        const factor = await window.webContents.executeJavaScript(HTML_PREVIEW_MEASURE_SCRIPT, true);
        if (!Number.isFinite(factor)) throw new Error('HTML preview returned an invalid fit factor.');
      } catch (error) {
        if (!window.isDestroyed()) console.error('[Cortex] Could not fit HTML preview to its viewport:', error?.message || error);
      }
    };
    window.webContents.on('did-finish-load', () => {
      if (window.isDestroyed()) return;
      void fitToViewport();
    });
    window.on('resize', () => {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => void fitToViewport(), 120);
    });
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle(title);
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      if (url === previewUrl) return;
      event.preventDefault();
      openExternal(url);
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    });
    window.on('closed', () => {
      clearTimeout(fitTimer);
      if (windows.get(resolved)?.window === window) windows.delete(resolved);
      snapshots.delete(id);
      cliHost.release(webContentsId);
    });

    try {
      await window.loadURL(previewUrl);
    } catch (error) {
      if (windows.get(resolved)?.window === window) windows.delete(resolved);
      snapshots.delete(id);
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return { open: true, path: resolved, reused: false };
  };

  ipcMain.handle('html-preview:open', async (event, input) => {
    assertMainWindowSender(event);
    return open(input?.path);
  });

  ipcMain.handle('html-preview:debug', async (event, input) => {
    assertMainWindowSender(event);
    const result = await open(input?.path);
    const entry = windows.get(result.path);
    if (!entry || entry.window.isDestroyed()) {
      const error = new Error('HTML preview closed before its debugger could open.');
      error.code = 'HTML_PREVIEW_DEBUG_UNAVAILABLE';
      throw error;
    }
    entry.window.webContents.openDevTools({ mode: 'detach', activate: true });
    return { ...result, debug: true };
  });

  // Whether a preview window for this file is open, and closing it: the
  // project bar treats an open preview as the hosted mini app "running".
  const liveEntry = (rawPath) => {
    let resolved;
    try { resolved = resolveHtmlPreviewPath(rawPath); } catch { return null; }
    const entry = windows.get(resolved);
    if (!entry) return null;
    if (entry.window.isDestroyed()) { windows.delete(resolved); return null; }
    return { resolved, entry };
  };

  ipcMain.handle('html-preview:status', async (event, input) => {
    assertMainWindowSender(event);
    return { open: liveEntry(input?.path) !== null };
  });

  ipcMain.handle('html-preview:close', async (event, input) => {
    assertMainWindowSender(event);
    const live = liveEntry(input?.path);
    if (!live) return { open: false, closed: false };
    live.entry.window.close();
    return { open: false, closed: true };
  });

  ipcMain.handle('html-preview:detect-archmap', async (event, input) => {
    assertMainWindowSender(event);
    const archmapPath = detectArchmapPath(input?.cwd);
    return archmapPath
      ? { available: true, path: archmapPath }
      : { available: false };
  });

  return {
    async start() {
      if (started) return;
      await isolated.protocol.handle(contentScheme, (request) => responseForHtmlPreview(snapshots, request.url));
      isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      isolated.setPermissionCheckHandler(() => false);
      started = true;
    },
    open,
    dispose() {
      ipcMain.removeHandler('html-preview:open');
      ipcMain.removeHandler('html-preview:debug');
      ipcMain.removeHandler('html-preview:status');
      ipcMain.removeHandler('html-preview:close');
      ipcMain.removeHandler('html-preview:detect-archmap');
      cliHost.dispose();
      for (const entry of windows.values()) {
        if (!entry.window.isDestroyed()) entry.window.destroy();
      }
      windows.clear();
      snapshots.clear();
      if (started) void isolated.protocol.unhandle(contentScheme);
      started = false;
    },
  };
}

module.exports = {
  createHtmlPreviewController,
  __testUtils: { detectArchmapPath, resolveHtmlPreviewPath, within, HTML_PREVIEW_MEASURE_SCRIPT },
};

'use strict';

function createWindowsInboundMediaWindow({ BrowserWindow, getAppUrl, onRendererLost = () => {} } = {}) {
  if (typeof BrowserWindow !== 'function' || typeof getAppUrl !== 'function' || typeof onRendererLost !== 'function') {
    throw new TypeError('The Windows inbound media window dependencies are invalid.');
  }
  let window = null;
  let loading = null;

  function mediaUrl() {
    const base = new URL(getAppUrl());
    return new URL('/local-concierge/inbound/windows/media', base.origin).toString();
  }

  async function ensure() {
    if (window && !window.isDestroyed()) return window;
    if (loading) return loading;
    loading = (async () => {
      const owned = new BrowserWindow({
        show: false,
        width: 320,
        height: 240,
        skipTaskbar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      window = owned;
      const expectedOrigin = new URL(getAppUrl()).origin;
      owned.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      owned.webContents.on('will-navigate', (event, target) => {
        try {
          if (new URL(target).origin === expectedOrigin) return;
        } catch { }
        event.preventDefault();
      });
      owned.webContents.on('render-process-gone', () => {
        if (window === owned) window = null;
        onRendererLost();
      });
      owned.on('closed', () => {
        if (window === owned) window = null;
      });
      await owned.loadURL(mediaUrl());
      return owned;
    })().finally(() => { loading = null; });
    return loading;
  }

  function destroy() {
    const owned = window;
    window = null;
    if (owned && !owned.isDestroyed()) owned.destroy();
  }

  return Object.freeze({
    ensure,
    destroy,
    webContents: () => window && !window.isDestroyed() ? window.webContents : null,
    exists: () => !!window && !window.isDestroyed(),
  });
}

module.exports = { createWindowsInboundMediaWindow };

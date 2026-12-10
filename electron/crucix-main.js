'use strict';

const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');

/**
 * Electron owner for the Crucix dashboard window.
 *
 * Like the Accountant controller this owns ONLY the window. The Next routes stay
 * the owner of install state, configuration, and the supervised Crucix process,
 * so opening this view can never start a second server or a second state root.
 *
 * The window loads Crucix's own dashboard from its loopback port. Two things
 * follow from that, and both are deliberate:
 *
 *  - It gets NO preload. The dashboard renders third-party OSINT content
 *    (including verbatim posts from public Telegram channels), so it is given no
 *    bridge to Cortex at all — there is nothing for hostile feed content to
 *    reach even if it achieves script execution in that renderer.
 *  - Navigation is confined to the Crucix origin. Anything else is handed to the
 *    system browser rather than followed in-window, so a link in a feed item
 *    cannot silently move this window somewhere else.
 */
function createCrucixController({
  BrowserWindow,
  ipcMain,
  shell,
  getAppUrl,
  getMainWindow,
  requireAppStoreSubscription = requireActiveAppStoreSubscription,
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || typeof getAppUrl !== 'function') {
    throw new Error('Crucix window requires Electron window, IPC, and app URL services.');
  }

  let crucixWindow = null;
  let currentOrigin = null;

  const status = () => ({
    available: true,
    open: !!crucixWindow && !crucixWindow.isDestroyed(),
    surface: 'native-dashboard-window',
    url: currentOrigin,
  });

  const assertMainWindowSender = (event) => {
    const mainWindow = getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
      const error = new Error('The Crucix window can only be opened from the Cortex workspace.');
      error.code = 'CRUCIX_UI_FORBIDDEN';
      throw error;
    }
  };

  // Upstream bug at the pinned revision: the dashboard never loads live data.
  //
  //   const hasInlineData = !!(D && D.meta);
  //   if (canProbeApi && !hasInlineData) { fetch('/api/data')… connectSSE(); }
  //   else if (hasInlineData) { init(); }        // ← no fetch, no SSE
  //
  // `D` is a snapshot from 2026-04-03 committed into jarvis.html so the page can
  // render straight off the filesystem. That makes `hasInlineData` permanently
  // true, so the fetch branch is unreachable and the dashboard is frozen on
  // April data — showing "116d ago" headlines with no sign anything is stale.
  //
  // We cannot fix it in place: the checkout is unmodified upstream and the
  // verify script asserts that. So the window performs the load the page should
  // have done, in the page's own scope, after every navigation. Defensive
  // throughout — if upstream restructures, this quietly does nothing rather than
  // breaking a dashboard that may by then work correctly on its own.
  const LIVE_DATA_BOOTSTRAP = `(async () => {
    try {
      if (typeof D === 'undefined' || typeof reinit !== 'function' || typeof connectSSE !== 'function') return 'skipped';
      if (D && D.meta && window.__cortexCrucixLive === D.meta.timestamp) return 'already-live';
      const res = await fetch('/api/data');
      if (!res.ok) return 'no-data';
      const data = await res.json();
      if (!data || !data.meta) return 'malformed';
      D = data;
      window.__cortexCrucixLive = data.meta.timestamp;
      reinit();
      connectSSE();
      return 'live:' + data.meta.timestamp;
    } catch (error) {
      return 'error:' + (error && error.message);
    }
  })()`;

  const applyLiveData = async (contents) => {
    try {
      const result = await contents.executeJavaScript(LIVE_DATA_BOOTSTRAP, true);
      if (typeof result === 'string' && result.startsWith('error')) {
        console.error('[Cortex] Crucix live-data bootstrap failed:', result);
      }
    } catch (error) {
      console.error('[Cortex] Crucix live-data bootstrap threw:', error?.message || error);
    }
  };

  const focus = () => {
    if (!crucixWindow || crucixWindow.isDestroyed()) return false;
    if (crucixWindow.isMinimized()) crucixWindow.restore();
    crucixWindow.show();
    crucixWindow.focus();
    return true;
  };

  /**
   * Ask Cortex to bring the supervised Crucix process up and tell us where it
   * is listening. Routed through the Next API rather than reimplemented here so
   * the supervisor, readiness poll, and port resolution stay in one place —
   * electron/ has no access to this codebase's TypeScript.
   */
  const ensureRunning = async () => {
    const response = await fetch(new URL('/api/appstore/crucix-config', getAppUrl()).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body.openUrl !== 'string') {
      throw new Error(body.error || 'Could not start Crucix.');
    }
    return body.openUrl;
  };

  const open = async () => {
    await requireAppStoreSubscription(getAppUrl);
    const openUrl = await ensureRunning();
    const origin = new URL(openUrl).origin;

    // A running window already points at the right server unless the user
    // changed the port, in which case send it to the new one.
    if (focus()) {
      if (currentOrigin !== origin) {
        currentOrigin = origin;
        await crucixWindow.loadURL(openUrl);
      }
      return status();
    }

    const window = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 960,
      minHeight: 640,
      title: 'Cortex Crucix',
      show: false,
      autoHideMenuBar: true,
      // Matches the dashboard's own dark HUD so there is no white flash.
      backgroundColor: '#05070d',
      webPreferences: {
        // No preload: the dashboard is third-party content and gets no bridge.
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
      },
    });
    crucixWindow = window;
    currentOrigin = origin;
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('Cortex Crucix');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      try {
        if (new URL(url).origin === currentOrigin) return;
      } catch {
        // Treat malformed navigation targets as unsafe.
      }
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
    });
    // Every navigation, not just the first: a reload re-runs the page's own
    // broken bootstrap and would go back to the April snapshot without this.
    window.webContents.on('did-finish-load', () => {
      void applyLiveData(window.webContents);
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    });
    window.on('closed', () => {
      // Closing the window does NOT stop Crucix: the supervisor owns the
      // process so sweeps keep feeding subscribed conversations.
      if (crucixWindow === window) {
        crucixWindow = null;
        currentOrigin = null;
      }
    });
    await window.loadURL(openUrl);
    return status();
  };

  /**
   * Start the event bridge on launch.
   *
   * The bridge lives in the Next server process, not here, because electron/ has
   * no access to this codebase's TypeScript (every other controller reaches app
   * logic over HTTP too). So this is a kick, not an owner.
   *
   * The route no-ops when no subscription is enabled, which is what keeps a
   * fresh install from holding a socket open and sweeping for nobody.
   */
  const startBridge = async (attempt = 0) => {
    try {
      const response = await fetch(new URL('/api/crucix/bridge', getAppUrl()).toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      if (!response.ok) throw new Error(`bridge start responded ${response.status}`);
    } catch (error) {
      // The Next server may still be coming up on a cold launch; retry a few
      // times before giving up quietly.
      if (attempt < 5) {
        const timer = setTimeout(() => void startBridge(attempt + 1), 2_000 * (attempt + 1));
        timer.unref?.();
        return;
      }
      console.error('[Cortex] Could not start the Crucix bridge:', error?.message || error);
    }
  };

  ipcMain.handle('crucix-status', () => status());
  ipcMain.handle('crucix-open', async (event) => {
    assertMainWindowSender(event);
    return open();
  });

  return {
    status,
    open,
    startBridge,
    dispose() {
      ipcMain.removeHandler('crucix-status');
      ipcMain.removeHandler('crucix-open');
      if (crucixWindow && !crucixWindow.isDestroyed()) crucixWindow.destroy();
      crucixWindow = null;
      currentOrigin = null;
    },
  };
}

module.exports = { createCrucixController };

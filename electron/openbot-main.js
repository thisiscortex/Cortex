'use strict';

const os = require('os');
const path = require('path');
const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');

/**
 * Where a bot's session folder lives. Duplicated from OPENBOT_SESSIONS_DIR in
 * lib/paths.ts rather than imported — this file is the plain-CommonJS main
 * process, that one is a TS module reached through Next's build, and the two
 * cannot share code without a bundler neither side already needs. Same
 * tradeoff BOT_ID_PATTERN already makes in lib/openbot-workspace.ts.
 *
 * Computing this here, not asking Next for it, is what actually removes the
 * delay: it is pure path arithmetic, no filesystem write and nothing that
 * needs the policy or the audit trail, so there is no reason it should wait
 * on an HTTP round trip to a route in a process that may still be compiling.
 */
function openbotSessionCwd(botId) {
  const base = process.env.CORTEX_OPENBOT_SESSIONS_DIR
    || path.join(
      process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i'),
      'openbot-sessions',
    );
  return path.join(base, botId);
}

/**
 * Electron owner for the OpenBot dashboard window.
 *
 * Like the Accountant and Crucix controllers this owns ONLY the window. The
 * Next routes stay the owner of install state, configuration, the policy, the
 * audit trail and every call that reaches a bot, so opening this view cannot
 * start a second supervisor, a second policy, or a second state root.
 *
 * It DOES get a preload, unlike the Crucix window. The difference is what is on
 * the page: Crucix renders third-party OSINT text, and this renders Cortex's
 * own React, with the bot's screen arriving as JPEG frames painted onto a
 * canvas. A frame cannot execute, so the page a bot opened never runs here.
 *
 * Navigation is confined to the Cortex origin. Anything else goes to the system
 * browser rather than being followed in-window, so a URL that ends up in this
 * window cannot silently move it somewhere else.
 */
function createOpenbotController({
  BrowserWindow,
  ipcMain,
  shell,
  getAppUrl,
  getMainWindow,
  requireAppStoreSubscription = requireActiveAppStoreSubscription,
}) {
  if (typeof BrowserWindow !== 'function' || !ipcMain || typeof getAppUrl !== 'function') {
    throw new Error('OpenBot window requires Electron window, IPC, and app URL services.');
  }

  let openbotWindow = null;

  const status = () => ({
    available: true,
    open: !!openbotWindow && !openbotWindow.isDestroyed(),
    surface: 'native-dashboard-window',
    url: (openbotWindow && !openbotWindow.isDestroyed() && openbotWindow.loadedSurface) || null,
  });

  const appOrigin = () => new URL(getAppUrl()).origin;

  /**
   * Which surface this window shows.
   *
   * The person's own answer decides, not the shape of their configuration.
   * `surface: 'copilot'` loads OpenBot's own app — channels, the agent roster,
   * its chat; anything else loads Cortex's dashboard, which is also where the
   * first-run screen lives for a deployment that has not been asked yet.
   *
   * IT USED TO BE INFERRED: a deployment with a CopilotKit key got the full
   * app, one without got the dashboard. That made saving a key a silent swap
   * of the whole window, with no way back and nothing that said what happened,
   * and it left "I want a key and this dashboard" unsayable.
   *
   * The health check stays. A choice is not a running container — one can be
   * stopped from Settings while this window is closed, and a window pointed at
   * a dead port shows a browser error where a working dashboard belongs.
   */
  const surfaceUrl = async () => {
    const fallback = new URL('/openbot', getAppUrl()).toString();
    try {
      const response = await fetch(new URL('/api/appstore/openbot-config', getAppUrl()).toString());
      if (!response.ok) return fallback;
      const body = await response.json();
      if (body?.config?.surface !== 'copilot') return fallback;
      const intelligence = body?.config?.intelligence;
      if (!intelligence?.available || !intelligence?.appUrl) return fallback;
      const health = await fetch(`${intelligence.appUrl}/health`).catch(() => null);
      return health?.ok ? intelligence.appUrl : fallback;
    } catch {
      return fallback;
    }
  };

  const assertMainWindowSender = (event) => {
    const mainWindow = getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
      const error = new Error('The OpenBot window can only be opened from the Cortex workspace.');
      error.code = 'OPENBOT_UI_FORBIDDEN';
      throw error;
    }
  };

  const focus = () => {
    if (!openbotWindow || openbotWindow.isDestroyed()) return false;
    if (openbotWindow.isMinimized()) openbotWindow.restore();
    openbotWindow.show();
    openbotWindow.focus();
    return true;
  };

  /**
   * Open the window, or bring it forward.
   *
   * `surface: 'dashboard'` forces Cortex's settings page instead of letting
   * `surfaceUrl` prefer the full OpenBot app. Turning that app on otherwise
   * takes the only door to the ports, the bot ceiling, the keys and the
   * CLI-coworker endpoint with it — the app has settings of its own, but they
   * are a different policy and a different trail, so losing this one loses
   * those. Its own route rather than a tab, for the same reason.
   *
   * A window already showing the app is navigated rather than left alone: it
   * is the same window, and the alternative is a button that appears to do
   * nothing.
   */
  const open = async (options = {}) => {
    await requireAppStoreSubscription(getAppUrl);
    const forced = options.surface === 'dashboard'
      ? new URL('/openbot/settings', getAppUrl()).toString()
      : null;

    if (openbotWindow && !openbotWindow.isDestroyed()) {
      focus();
      if (forced && openbotWindow.loadedSurface !== forced) {
        openbotWindow.loadedSurface = forced;
        await openbotWindow.loadURL(forced);
      }
      return status();
    }

    const window = new BrowserWindow({
      // Wide by default: the live screen is a 1280-wide browser viewport, and a
      // window that shows it scaled down to half is a window nobody can drive.
      width: 1420,
      height: 900,
      minWidth: 960,
      minHeight: 640,
      title: 'OpenBot',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#080808',
      webPreferences: {
        preload: path.join(__dirname, 'openbot-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    openbotWindow = window;
    window.setMenu(null);
    window.on('page-title-updated', (event) => {
      event.preventDefault();
      if (!window.isDestroyed()) window.setTitle('OpenBot');
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, url) => {
      try {
        const origin = new URL(url).origin;
        // Cortex's own origin, or the loopback origin of the OpenBot app this
        // window was opened on. Anything else goes to the system browser, so a
        // link inside a bot's transcript cannot move this window.
        if (origin === appOrigin()) return;
        const loaded = openbotWindow?.loadedSurface;
        if (loaded && origin === new URL(loaded).origin) return;
      } catch {
        // Treat malformed navigation targets as unsafe.
      }
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell?.openExternal?.(url);
    });
    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    });
    window.on('closed', () => {
      if (openbotWindow === window) openbotWindow = null;
    });
    const target = forced || await surfaceUrl();
    openbotWindow.loadedSurface = target;
    await window.loadURL(target);
    return status();
  };

  /**
   * Ask the Cortex workspace to open a chat about one bot.
   *
   * The dashboard is the wrong place to hold a conversation — Cortex already
   * owns sessions, transcripts and memory, and a second chat here would be a
   * second place conversations live. So this focuses the workspace and hands it
   * a bot id; the renderer decides what a draft about that bot looks like.
   *
   * A bot id and nothing else crosses this boundary. No message text, no
   * command: the person reads and sends whatever draft appears.
   */
  const askAboutBot = (event, rawBotId) => {
    if (!openbotWindow || openbotWindow.isDestroyed() || event.sender.id !== openbotWindow.webContents.id) {
      const error = new Error('Only the OpenBot window may ask the workspace to open a chat.');
      error.code = 'OPENBOT_ASK_FORBIDDEN';
      throw error;
    }
    const botId = typeof rawBotId === 'string' ? rawBotId.trim() : '';
    // The same rule the supervisor holds bot ids to, applied before this one
    // reaches a renderer that will put it in a prompt.
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(botId)) {
      throw new Error('That is not a usable bot id.');
    }
    const mainWindow = getMainWindow?.();
    if (!mainWindow || mainWindow.isDestroyed()) {
      throw new Error('The Cortex workspace is not open.');
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('openbot:ask', { botId, cwd: openbotSessionCwd(botId) });
    return { ok: true };
  };

  /**
   * Take this window into the full OpenBot app.
   *
   * The setup flow ends with a container that is finally answering, and the
   * window is still on Cortex's page. It cannot walk there itself: navigation
   * is confined to Cortex's origin, so a `window.location` at the app's port
   * would be treated as a link out and handed to the system browser.
   *
   * NO URL CROSSES THIS BOUNDARY. The renderer asks to go, and this decides
   * where — from Cortex's own configuration, re-read now — so a compromised
   * dashboard cannot use this to point the window at something it chose. The
   * same `/health` probe as `surfaceUrl` gates it: refusing to move is better
   * than landing on a connection error with no way back.
   */
  const enterApp = async (event) => {
    if (!openbotWindow || openbotWindow.isDestroyed() || event.sender.id !== openbotWindow.webContents.id) {
      const error = new Error('Only the OpenBot window may open the OpenBot app.');
      error.code = 'OPENBOT_ENTER_FORBIDDEN';
      throw error;
    }
    const response = await fetch(new URL('/api/appstore/openbot-config', getAppUrl()).toString());
    if (!response.ok) return { ok: false, error: 'Could not read the OpenBot configuration.' };
    const body = await response.json();
    const intelligence = body?.config?.intelligence;
    if (body?.config?.surface !== 'copilot') {
      return { ok: false, error: 'This deployment is set to Cortex OpenBot.' };
    }
    if (!intelligence?.available || !intelligence?.appUrl) {
      return { ok: false, error: 'CopilotKit is not connected yet.' };
    }
    const health = await fetch(`${intelligence.appUrl}/health`).catch(() => null);
    if (!health?.ok) return { ok: false, error: 'OpenBot is not answering yet.' };
    openbotWindow.loadedSurface = intelligence.appUrl;
    await openbotWindow.loadURL(intelligence.appUrl);
    return { ok: true, url: intelligence.appUrl };
  };

  ipcMain.handle('openbot-enter-app', enterApp);
  ipcMain.handle('openbot-status', () => status());
  ipcMain.handle('openbot-ask', askAboutBot);
  ipcMain.handle('openbot-open', async (event, options) => {
    assertMainWindowSender(event);
    // Only the one flag crosses this boundary, and only as an exact match:
    // anything else is a URL this window would be told to load.
    return open({ surface: options?.surface === 'dashboard' ? 'dashboard' : 'auto' });
  });

  return {
    status,
    open,
    dispose() {
      ipcMain.removeHandler('openbot-status');
      ipcMain.removeHandler('openbot-enter-app');
      ipcMain.removeHandler('openbot-open');
      ipcMain.removeHandler('openbot-ask');
      if (openbotWindow && !openbotWindow.isDestroyed()) openbotWindow.destroy();
      openbotWindow = null;
    },
  };
}

module.exports = { createOpenbotController };

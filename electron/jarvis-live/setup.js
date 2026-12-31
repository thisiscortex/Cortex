'use strict';

// Binds Jarvis Live to Electron: IPC, screen capture, stop shortcut and hands.
const path = require('path');
const { createJarvisLive } = require('./service');
const { registerJarvisLiveIpc } = require('./ipc');
const { createHands } = require('./hands');
const { createOwnWindows } = require('./own-windows');
const { createAppUi } = require('./app-ui');
const { createAppMenu, createMenuOpener } = require('./app-menu');
const { listSurfaces, ownBounds } = require('./windows');
const { orderedDisplays, videoLayout, movesScreens } = require('./screens');

const STOP_SHORTCUT = 'CommandOrControl+Alt+.';

function setupJarvisLive({ app, ipcMain, screen, globalShortcut, desktopCapturer, session, BrowserWindow, systemPreferences, driver, arbitration, isTrustedSender, hud, showCortex, mainWindow, turboAccess, internalBrowser, onLine, getMenu, menuRunners }) {
  const primary = () => screen.getPrimaryDisplay();
  const displays = () => orderedDisplays(screen);
  // Moves a Chat HUD that covers the point out of the way for this one input.
  async function perform(tool, args, point) {
    // Input never lands on an open menu, which holds Quit: it closes first.
    if (tool !== 'list_windows' && tool !== 'invoke_menu') await menuOpener.close();
    const overlay = point && arbitration();
    const decision = overlay && await overlay.beginClickArbitration(point);
    if (decision?.action === 'fail') throw new Error('The Chat HUD covers that point and could not be moved.');
    try {
      return await driver().desktop(tool, args);
    } finally {
      if (decision?.action === 'moved') await overlay.endClickArbitration();
    }
  }
  const menuOpener = createMenuOpener({ perform });
  const hands = createHands({
    perform,
    getDisplays: displays,
    // CuaDriver takes pixels in the main screen's scale, from its top-left corner; other screens lie outside it.
    toScreenPoint: (point) => {
      if (process.platform === 'win32') return screen.dipToScreenPoint(point);
      const { bounds, scaleFactor } = primary();
      return { x: Math.round((point.x - bounds.x) * scaleFactor), y: Math.round((point.y - bounds.y) * scaleFactor) };
    },
    getCursor: () => screen.getCursorScreenPoint(),
    getFocusedOwnBounds: () => BrowserWindow.getFocusedWindow()?.getBounds() ?? null,
    getOwnBounds: () => ownBounds(BrowserWindow.getAllWindows()),
  });
  // Shared with normal Jarvis and typed chats, which reach it through the desktop host.
  const appMenu = createAppMenu({ opener: process.platform === 'darwin' ? menuOpener : undefined, getMenu, window: () => mainWindow() ?? undefined, runners: menuRunners });
  const otherWindows = () => listSurfaces(BrowserWindow.getAllWindows(), mainWindow());
  const controller = registerJarvisLiveIpc({
    ipcMain,
    isTrustedSender,
    onLine,
    ready: () => {
      if (!driver()?.installed()) throw new Error('Install the Computer Control driver first.');
    },
    videoSize: () => videoLayout(displays()),
    announceCall: () => BrowserWindow.getAllWindows().forEach((window) => {
      if (!window.isDestroyed()) window.webContents.send('jarvis-live:event', { kind: 'call-starting' });
    }),
    // macOS grants belong to this build of the app; without them a call cannot see or act.
    permissions: () => (process.platform === 'darwin'
      ? { accessibility: systemPreferences.isTrustedAccessibilityClient(false) === true, screen: systemPreferences.getMediaAccessStatus('screen') === 'granted' }
      : { accessibility: true, screen: true }),
    stopShortcut: {
      register: (onPress) => globalShortcut.register(STOP_SHORTCUT, onPress),
      unregister: () => globalShortcut.unregister(STOP_SHORTCUT),
    },
    createService: (emit) => createJarvisLive({
      storeFile: path.join(app.getPath('userData'), 'jarvis-live.json'),
      execute: hands,
      appUi: createAppUi({
        target: async (where, id) => {
          if (where === 'browser') return internalBrowser.activeView();
          if (id !== undefined) return otherWindows().find((item) => item.id === id) ?? null;
          return { contents: (await showCortex()).webContents };
        },
        openUrl: (url) => internalBrowser.open(url),
        menu: appMenu,
        front: async (id) => {
          const other = id !== undefined && otherWindows().find((item) => item.id === id);
          if (!other) return void await showCortex();
          other.window.show();
          other.window.focus();
        },
        others: () => otherWindows().map(({ id, title }) => ({ id, title })),
      }),
      ownWindows: createOwnWindows({ hud, showCortex, turboAccess }),
      emit,
      log: (event, data) => {
        console.log('[jarvis-live]', event, JSON.stringify(data));
        if (event === 'call-stopped') void menuOpener.close().catch(() => {});
      },
    }),
  });

  // The renderer cannot pick a source: it gets the screen it named for its call, or nothing.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const deny = () => { try { callback({}); } catch { /* Electron throws when video is denied. */ } };
    if (!controller.ownsFrame(request.frame)) return deny();
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then((sources) => {
      const wanted = displays()[controller.source()] || primary();
      const source = sources.find((item) => item.display_id === String(wanted.id)) || (wanted.id === primary().id ? sources[0] : null);
      if (source && controller.ownsFrame(request.frame)) callback({ video: source });
      else deny();
    }, deny);
  });

  // Screen numbers and coordinates are only valid for the layout the call started with.
  const changed = () => { void controller.stop('display-changed'); };
  screen.on('display-metrics-changed', (_event, _display, metrics) => { if (movesScreens(metrics)) changed(); });
  screen.on('display-removed', changed);
  screen.on('display-added', changed);

  // Cortex's media policy allows audio only; screen capture is granted to the calling window alone.
  const allowsPermissionRequest = (webContents, permission, details) => (
    permission === 'display-capture' && details?.isMainFrame === true && controller.ownsFrame(webContents?.mainFrame)
  );

  const menu = async (args) => {
    if (args.item) await showCortex();
    return appMenu(args);
  };

  /** The same switch for `cortex_click_block` from a chat or its voice; no `blocked` reads it. */
  const clickBlock = (blocked) => {
    if (typeof blocked === 'boolean') controller.setBlockCortex(blocked);
    return controller.blocksCortex();
  };

  return { menu, clickBlock, dispose: () => controller.dispose(), stop: controller.stop, conversation: controller.conversation, allowsPermissionRequest };
}

module.exports = { setupJarvisLive, STOP_SHORTCUT };

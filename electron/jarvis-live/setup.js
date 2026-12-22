'use strict';

// Binds Jarvis Live to Electron: IPC, screen capture, stop shortcut and hands.
const path = require('path');
const { createJarvisLive } = require('./service');
const { registerJarvisLiveIpc } = require('./ipc');
const { createHands } = require('./hands');

const STOP_SHORTCUT = 'CommandOrControl+Alt+.';
const VIDEO_WIDTH = 1280;

function setupJarvisLive({ app, ipcMain, screen, globalShortcut, desktopCapturer, session, BrowserWindow, driver, arbitration, isTrustedSender }) {
  const primary = () => screen.getPrimaryDisplay();
  // Moves a Chat HUD that covers the point out of the way for this one input.
  async function perform(tool, args, point) {
    const overlay = point && arbitration();
    const decision = overlay && await overlay.beginClickArbitration(point);
    if (decision?.action === 'fail') throw new Error('The Chat HUD covers that point and could not be moved.');
    try {
      return await driver().desktop(tool, args);
    } finally {
      if (decision?.action === 'moved') await overlay.endClickArbitration();
    }
  }
  const hands = createHands({
    perform,
    getDisplayBounds: () => primary().bounds,
    // CuaDriver takes physical pixels of the main screen.
    toScreenPoint: (point) => {
      if (process.platform === 'win32') return screen.dipToScreenPoint(point);
      const { bounds, scaleFactor } = primary();
      return { x: Math.round((point.x - bounds.x) * scaleFactor), y: Math.round((point.y - bounds.y) * scaleFactor) };
    },
    getCursor: () => screen.getCursorScreenPoint(),
    getFocusedOwnBounds: () => BrowserWindow.getFocusedWindow()?.getBounds() ?? null,
  });
  const controller = registerJarvisLiveIpc({
    ipcMain,
    isTrustedSender,
    ready: () => {
      if (!driver()?.installed()) throw new Error('Install the Computer Control driver first.');
    },
    videoSize: () => {
      const { width, height } = primary().bounds;
      return { width: VIDEO_WIDTH, height: Math.round((VIDEO_WIDTH * height) / width) };
    },
    stopShortcut: {
      register: (onPress) => globalShortcut.register(STOP_SHORTCUT, onPress),
      unregister: () => globalShortcut.unregister(STOP_SHORTCUT),
    },
    createService: (emit) => createJarvisLive({
      storeFile: path.join(app.getPath('userData'), 'jarvis-live.json'),
      execute: hands,
      emit,
      log: (event, data) => console.log('[jarvis-live]', event, JSON.stringify(data)),
    }),
  });

  // The renderer cannot pick a source: it gets the main screen, during its own call, or nothing.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const deny = () => { try { callback({}); } catch { /* Electron throws when video is denied. */ } };
    if (!controller.ownsFrame(request.frame)) return deny();
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then((sources) => {
      const source = sources.find((item) => item.display_id === String(primary().id)) || sources[0];
      if (source && controller.ownsFrame(request.frame)) callback({ video: source });
      else deny();
    }, deny);
  });

  // Coordinates are only valid for the display the call started with.
  const changed = () => { void controller.stop('display-changed'); };
  screen.on('display-metrics-changed', changed);
  screen.on('display-removed', changed);

  // Cortex's media policy allows audio only; screen capture is granted to the calling window alone.
  const allowsPermissionRequest = (webContents, permission, details) => (
    permission === 'display-capture' && details?.isMainFrame === true && controller.ownsFrame(webContents?.mainFrame)
  );

  return { dispose: () => controller.dispose(), stop: controller.stop, allowsPermissionRequest };
}

module.exports = { setupJarvisLive, STOP_SHORTCUT, VIDEO_WIDTH };

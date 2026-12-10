'use strict';

const { createAnalyticsInstallState } = require('./analytics-install-state');

const LAUNCH_CHANNEL = 'product-analytics-launch';

// The workspace renderer hosts the Firebase SDK. This controller hands it the
// facts only Electron main knows (see analytics-install-state.js).
function createProductAnalyticsController({ ipcMain, getMainWindow, storageDir, app, fs, now, processStartMs }) {
  if (!ipcMain || !storageDir) throw new Error('Product analytics requires IPC and a storage directory.');
  const install = createAnalyticsInstallState({ storageDir, app, fs, now, processStartMs });
  let launchClaimed = false;

  const assertMainWindowSender = (event) => {
    const owner = getMainWindow?.();
    const contents = owner && !owner.isDestroyed() ? owner.webContents : null;
    if (!contents || event.sender.id !== contents.id) {
      const error = new Error('Product analytics is only available to the workspace window.');
      error.code = 'PRODUCT_ANALYTICS_FORBIDDEN';
      throw error;
    }
  };

  // One claim per process: a renderer reload must not count a new session.
  ipcMain.handle(LAUNCH_CHANNEL, (event) => {
    assertMainWindowSender(event);
    const claim = launchClaimed
      ? { firstLaunch: false, sessionStart: false }
      : { firstLaunch: install.isFirstLaunch(), sessionStart: true };
    launchClaimed = true;
    return { ...claim, buildChannel: install.buildChannel };
  });

  return {
    start: () => install.start(),
    dispose() {
      ipcMain.removeHandler(LAUNCH_CHANNEL);
    },
  };
}

module.exports = { createProductAnalyticsController, PRODUCT_ANALYTICS_LAUNCH_CHANNEL: LAUNCH_CHANNEL };

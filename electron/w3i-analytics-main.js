'use strict';

const { createAnalyticsInstallState } = require('./analytics-install-state');

const LAUNCH_CHANNEL = 'w3i-analytics-launch';
const EVENT_CHANNEL = 'w3i-analytics-event';
const MAX_PENDING_EVENTS = 20;
// Keep in sync with RELAYED_EVENT_NAMES in lib/analytics/events.ts.
const RELAYED_EVENTS = new Set([
  'referral_dashboard_open',
  'wallet_configured',
  'sweet_sign_in_click',
  'sweet_wallet_reset',
  'dashboard_app_switch',
  'referral_link_generated',
]);

// The workspace renderer hosts the Firebase SDK. This controller owns the two
// facts the renderer cannot know on its own: whether this is the install's
// first launch (renderer storage is scoped to a port that can change) and
// events raised outside that renderer, which it relays over IPC.
function createW3iAnalyticsController({ ipcMain, getMainWindow, storageDir, app, fs, now, processStartMs }) {
  if (!ipcMain || !storageDir) throw new Error('W3I analytics requires IPC and a storage directory.');
  const install = createAnalyticsInstallState({ storageDir, app, fs, now, processStartMs });
  let launchClaimed = false;
  let rendererReady = false;
  const pending = [];

  const mainWebContents = () => {
    const owner = getMainWindow?.();
    return owner && !owner.isDestroyed() ? owner.webContents : null;
  };

  const assertMainWindowSender = (event) => {
    const contents = mainWebContents();
    if (!contents || event.sender.id !== contents.id) {
      const error = new Error('W3I analytics is only available to the workspace window.');
      error.code = 'W3I_ANALYTICS_FORBIDDEN';
      throw error;
    }
  };

  // Params are identifiers and flags only; callers never pass user content.
  const track = (name, params = {}) => {
    if (!RELAYED_EVENTS.has(name)) return;
    const event = { name, params };
    const contents = rendererReady ? mainWebContents() : null;
    if (contents) {
      contents.send(EVENT_CHANNEL, event);
      return;
    }
    if (pending.length >= MAX_PENDING_EVENTS) pending.shift();
    pending.push(event);
  };

  // One claim per process: a renderer reload must not count a new session.
  ipcMain.handle(LAUNCH_CHANNEL, (event) => {
    assertMainWindowSender(event);
    rendererReady = true;
    const claim = launchClaimed
      ? { firstLaunch: false, sessionStart: false }
      : { firstLaunch: install.isFirstLaunch(), sessionStart: true };
    launchClaimed = true;
    return { ...claim, buildChannel: install.buildChannel, pending: pending.splice(0) };
  });

  return {
    track,
    start: () => install.start(),
    dispose() {
      ipcMain.removeHandler(LAUNCH_CHANNEL);
    },
  };
}

module.exports = { createW3iAnalyticsController, W3I_ANALYTICS_EVENT_CHANNEL: EVENT_CHANNEL };

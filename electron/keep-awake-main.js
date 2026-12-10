'use strict';

const fsDefault = require('node:fs');
const path = require('node:path');
const { isExactMainTopFrame } = require('./task-notification-permission-main');

const SCHEMA_VERSION = 1;
const POLL_INTERVAL_MS = 5_000;
// Lets the system sleep the display but not suspend, so long agent turns keep
// running with the lid open and the screen off. Matches Claude Desktop.
const BLOCKER_TYPE = 'prevent-app-suspension';

function defaultPreferences() {
  return { schemaVersion: SCHEMA_VERSION, enabled: false };
}

function normalizeKeepAwakePreferences(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== SCHEMA_VERSION) {
    return defaultPreferences();
  }
  return { schemaVersion: SCHEMA_VERSION, enabled: value.enabled === true };
}

function hasRunningTurn(payload) {
  return Array.isArray(payload?.running) && payload.running.some((entry) => (
    !!entry && typeof entry === 'object' && entry.state !== 'stopping'
  ));
}

/**
 * Keeps the computer from sleeping while any Cortex turn is running, when the
 * user opts in. Electron main owns the power-save blocker because the
 * renderer can be closed or reloaded mid-turn; the running-turn list comes
 * from the same metadata-only Next feed the desktop pet polls.
 */
function createKeepAwakeController({
  app,
  ipcMain,
  powerSaveBlocker,
  getAppUrl,
  getMainWebContents,
  fetchImpl = globalThis.fetch,
  fs = fsDefault,
  pollIntervalMs = POLL_INTERVAL_MS,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval,
  log = console,
}) {
  const userData = app.getPath('userData');
  const preferencesPath = path.join(userData, 'keep-awake-preferences.json');
  let preferences = defaultPreferences();
  let blockerId = null;
  let pollTimer = null;
  let pollInFlight = null;
  let disposed = false;

  try {
    preferences = normalizeKeepAwakePreferences(JSON.parse(fs.readFileSync(preferencesPath, 'utf8')));
  } catch {
    preferences = defaultPreferences();
  }

  function persist() {
    fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
    const temporary = `${preferencesPath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(preferences, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(temporary, preferencesPath);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  function isBlocking() {
    return blockerId !== null && powerSaveBlocker.isStarted(blockerId);
  }

  function setBlocking(next) {
    if (next === isBlocking()) return;
    if (next) {
      blockerId = powerSaveBlocker.start(BLOCKER_TYPE);
      log.info?.('[keep-awake] blocker started', { id: blockerId });
      return;
    }
    if (blockerId !== null) powerSaveBlocker.stop(blockerId);
    log.info?.('[keep-awake] blocker stopped', { id: blockerId });
    blockerId = null;
  }

  async function poll() {
    try {
      const response = await fetchImpl(new URL('/api/session/running', getAppUrl()), {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return;
      const running = hasRunningTurn(await response.json());
      if (!disposed && preferences.enabled) setBlocking(running);
    } catch {
      // Next can be briefly unavailable during startup or reload. Keep the
      // current blocker state and reconcile on the next poll.
    } finally {
      pollInFlight = null;
    }
  }

  /** One poll at a time; overlapping callers share the in-flight poll. */
  function refresh() {
    if (disposed || !preferences.enabled || typeof fetchImpl !== 'function') return Promise.resolve();
    if (!pollInFlight) pollInFlight = poll();
    return pollInFlight;
  }

  function stopPolling() {
    if (pollTimer) clearIntervalImpl(pollTimer);
    pollTimer = null;
  }

  function apply() {
    if (disposed) return;
    if (!preferences.enabled) {
      stopPolling();
      setBlocking(false);
      return;
    }
    if (!pollTimer) {
      pollTimer = setIntervalImpl(() => { void refresh(); }, pollIntervalMs);
      pollTimer?.unref?.();
    }
    void refresh();
  }

  function status() {
    return { enabled: preferences.enabled, active: isBlocking() };
  }

  function setEnabled(value) {
    if (typeof value?.enabled !== 'boolean') {
      throw Object.assign(new Error('Keep awake setting is invalid.'), { code: 'KEEP_AWAKE_INVALID' });
    }
    const previous = preferences;
    preferences = { schemaVersion: SCHEMA_VERSION, enabled: value.enabled };
    try { persist(); }
    catch (error) { preferences = previous; throw error; }
    apply();
    return status();
  }

  function assertSender(event) {
    if (isExactMainTopFrame(event, getMainWebContents, getAppUrl)) return;
    throw Object.assign(new Error('Keep awake settings require the Cortex workspace top frame.'), { code: 'KEEP_AWAKE_FORBIDDEN' });
  }

  const handlers = {
    'keep-awake:status': () => status(),
    'keep-awake:set': (value) => setEnabled(value),
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, value) => {
      assertSender(event);
      return handler(value);
    });
  }

  return {
    start: apply,
    status,
    setEnabled,
    refresh,
    dispose() {
      disposed = true;
      stopPolling();
      if (blockerId !== null) powerSaveBlocker.stop(blockerId);
      blockerId = null;
      for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
    },
  };
}

module.exports = {
  createKeepAwakeController,
  defaultPreferences,
  normalizeKeepAwakePreferences,
  hasRunningTurn,
};

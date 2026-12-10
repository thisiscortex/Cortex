'use strict';

const fsDefault = require('fs');
const path = require('path');

const SCHEMA_VERSION = 1;
const RECORD_FILE = 'analytics-install.json';
// Chromium creates these during the very launch being classified, so their
// existence alone proves nothing. A marker created before this process started
// means the product ran before analytics shipped: not a first launch.
const PRIOR_RUN_MARKERS = ['Local Storage', 'Preferences'];
// Chromium may create a marker a moment before the process clock; allow slack.
const START_SLACK_MS = 2000;

// The facts the renderer cannot know on its own, shared by every product's
// analytics controller so the rules cannot drift apart:
//  - whether this is the install's first launch (renderer storage is scoped to
//    a port that can change), persisted in `analytics-install.json`;
//  - whether the app is a packaged build or a source checkout (`buildChannel`).
function createAnalyticsInstallState({
  storageDir,
  app,
  fs = fsDefault,
  now = () => new Date(),
  processStartMs = now().getTime() - process.uptime() * 1000,
}) {
  if (!storageDir) throw new Error('Analytics install state requires a storage directory.');
  const root = path.resolve(storageDir);
  const recordPath = path.join(root, RECORD_FILE);
  const buildChannel = app?.isPackaged === true ? 'packaged' : 'dev';
  let firstLaunch = false;

  const recordExists = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
      return saved?.schemaVersion === SCHEMA_VERSION;
    } catch {
      return false;
    }
  };

  const createdBeforeThisProcess = (name) => {
    try {
      const stat = fs.statSync(path.join(root, name));
      // Some filesystems report no birth time; the modification time is then
      // the best available evidence.
      const created = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
      return created < processStartMs - START_SLACK_MS;
    } catch {
      return false;
    }
  };

  const persist = (priorRun) => {
    fs.mkdirSync(root, { recursive: true });
    const temp = `${recordPath}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      recordedAt: now().toISOString(),
      priorRun,
    }));
    fs.renameSync(temp, recordPath);
  };

  return {
    buildChannel,
    isFirstLaunch: () => firstLaunch,
    /** Records the install once; call before the renderer claims launch state. */
    start() {
      if (recordExists()) return;
      const priorRun = PRIOR_RUN_MARKERS.some(createdBeforeThisProcess);
      try {
        persist(priorRun);
        firstLaunch = !priorRun;
      } catch (error) {
        // Without a durable record a first launch could repeat; skip it.
        console.warn('[analytics] could not record install state:', error?.message || error);
      }
    },
  };
}

module.exports = { createAnalyticsInstallState };

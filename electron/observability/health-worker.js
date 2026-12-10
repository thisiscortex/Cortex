'use strict';
// Observer runs in another thread: an interval on the observed event loop
// cannot detect that loop stalling. This emits health metadata, not a stack.
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { sendReport } = require('./host');
const { createQueue } = require('./queue');

const { directory, config, defaultEnabled, thresholdMs = 10000 } = workerData;
// No listener or SDK in the observer. Reuse the queue/egress/consent owner.
function enabled() {
  try {
    const preference = JSON.parse(fs.readFileSync(path.join(directory, 'preferences.json'), 'utf8'));
    return preference.schemaVersion === 1 && preference.enabled === true;
  } catch (error) { return error.code === 'ENOENT' && defaultEnabled; }
}
const queue = createQueue({ directory: path.join(directory, 'queue'), config, enabled,
  send: (event, signal) => sendReport(config, event, signal) });
const capture = metadata => queue.enqueue({}, metadata);
let lastBeat = Date.now();
let lastTick = lastBeat;
let blocked = false;
let paused = false;
parentPort.on('message', message => {
  if (message === 'beat') {
    if (blocked) capture({ runtime: 'main', operation: 'recovered', category: 'operational' });
    lastBeat = Date.now(); blocked = false;
  } else if (message === 'pause') paused = true;
  else if (message === 'resume') { paused = false; lastBeat = Date.now(); lastTick = lastBeat; blocked = false; }
  else if (message === 'dispose') { queue.dispose(); process.exit(0); }
});
const timer = setInterval(() => {
  const now = Date.now();
  // A machine suspend also pauses the observer. Reset instead of reporting
  // a storm at resume; powerMonitor explicitly pauses ordinary OS sleep.
  if (now - lastTick > thresholdMs * 2) { lastBeat = now; blocked = false; }
  lastTick = now;
  if (!paused && !blocked && now - lastBeat >= thresholdMs) {
    blocked = true;
    capture({ runtime: 'main', operation: 'event_loop_block' });
    void queue.drain();
  }
}, Math.min(1000, thresholdMs / 2));
timer.unref();

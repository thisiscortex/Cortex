'use strict';

// Runs the read-only call UI recorder for the macOS 14/15 setup card and keeps
// every step of one session in one log file the user can send back.

const fsDefault = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn: spawnDefault } = require('node:child_process');

// Step id -> seconds recorded. The card explains what to do during each.
const STEPS = Object.freeze({
  baseline: 15,
  incoming_ringing: 40,
  incoming_in_call: 45,
  outgoing_dial: 40,
  outgoing_in_call: 45,
});

/** macOS 14 and 15 (Darwin 23, 24) only. */
function callUiProbeSupported({ platform = process.platform, release = os.release() } = {}) {
  if (platform !== 'darwin') return false;
  const major = Number(String(release).split('.')[0]);
  return major === 23 || major === 24;
}

function createCallUiProbe({
  helperPath, logDirectory, fs = fsDefault, spawn = spawnDefault, now = () => new Date(),
}) {
  let logFile = null;
  let running = null;
  const done = new Set();

  function status() {
    return {
      steps: Object.entries(STEPS).map(([id, seconds]) => ({ id, seconds, done: done.has(id) })),
      running,
      file: logFile,
    };
  }

  async function run(step) {
    if (!Object.hasOwn(STEPS, step)) return { ok: false, code: 'unknown_step', ...status() };
    if (running) return { ok: false, code: 'busy', ...status() };
    if (!fs.existsSync(helperPath)) return { ok: false, code: 'helper_missing', ...status() };
    fs.mkdirSync(logDirectory, { recursive: true });
    if (!logFile) {
      const stamp = now().toISOString().replace(/[:.]/g, '-');
      logFile = path.join(logDirectory, `call-ui-${stamp}.log`);
    }
    running = step;
    const output = fs.openSync(logFile, 'a', 0o600);
    try {
      fs.writeSync(output, `\n\n######## STEP ${step} ${now().toISOString()}\n`);
      const code = await new Promise((resolve) => {
        const child = spawn(helperPath, ['--seconds', String(STEPS[step])], {
          stdio: ['ignore', output, output],
          // Reading the pictures afterwards can take minutes; this only
          // stops a hung helper.
          timeout: (STEPS[step] + 420) * 1000,
        });
        child.on('error', () => resolve(-1));
        child.on('close', resolve);
      });
      if (code !== 0) return { ok: false, code: 'helper_failed', ...status() };
      done.add(step);
      running = null;
      return { ok: true, ...status() };
    } finally {
      running = null;
      fs.closeSync(output);
    }
  }

  return Object.freeze({ status, run, file: () => logFile });
}

/** The IPC surface of the card, kept out of main.js. */
function registerCallUiProbeIpc({ ipcMain, isTrusted, shell, systemPreferences, helperPath, logDirectory }) {
  const supported = callUiProbeSupported();
  const probe = createCallUiProbe({ helperPath, logDirectory });
  ipcMain.handle('local-concierge:ui-probe', async (event, action, step) => {
    if (!isTrusted(event) || !supported) return { supported: false };
    if (action === 'run') {
      // Raises the macOS prompt the first time; the log records the result.
      systemPreferences.isTrustedAccessibilityClient(true);
      return { supported, ...await probe.run(step) };
    }
    if (action === 'reveal' && probe.file()) shell.showItemInFolder(probe.file());
    return { supported, ...probe.status() };
  });
}

module.exports = { STEPS, callUiProbeSupported, createCallUiProbe, registerCallUiProbeIpc };

'use strict';

// Runs the read-only call UI recorder for the macOS 14/15 setup card and keeps
// every step of one session in one log file the user can send back. Cortex does
// what it can itself (opens FaceTime, dials, opens the settings it is missing),
// so the person only has to pick up and hang up.

const fsDefault = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn: spawnDefault, execFile } = require('node:child_process');

// Step id -> seconds recorded. The card explains what to do during each.
const STEPS = Object.freeze({ baseline: 12, incoming: 80, outgoing: 70 });
// Time for FaceTime to draw, and for the recorder to be running before a dial.
const SETTLE_MS = 3_000;
const E164 = /^\+[1-9]\d{7,14}$/;
const SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_';

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const openFaceTimeApp = () => new Promise((resolve) => {
  execFile('/usr/bin/open', ['-b', 'com.apple.FaceTime'], { timeout: 5_000 }, () => resolve());
});

/** macOS 14 and 15 (Darwin 23, 24) only. */
function callUiProbeSupported({ platform = process.platform, release = os.release() } = {}) {
  if (platform !== 'darwin') return false;
  const major = Number(String(release).split('.')[0]);
  return major === 23 || major === 24;
}

function createCallUiProbe({
  helperPath, logDirectory, fs = fsDefault, spawn = spawnDefault, now = () => new Date(),
  dial = null, openFaceTime = openFaceTimeApp, wait = pause,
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

  async function run(step, phone) {
    if (!Object.hasOwn(STEPS, step)) return { ok: false, code: 'unknown_step', ...status() };
    if (running) return { ok: false, code: 'busy', ...status() };
    if (!fs.existsSync(helperPath)) return { ok: false, code: 'helper_missing', ...status() };
    const number = String(phone ?? '').replace(/[\s().-]/g, '');
    if (step === 'outgoing' && !E164.test(number)) return { ok: false, code: 'number_invalid', ...status() };
    fs.mkdirSync(logDirectory, { recursive: true });
    if (!logFile) {
      const stamp = now().toISOString().replace(/[:.]/g, '-');
      logFile = path.join(logDirectory, `call-ui-${stamp}.log`);
    }
    running = step;
    const output = fs.openSync(logFile, 'a', 0o600);
    try {
      fs.writeSync(output, `\n\n######## STEP ${step} ${now().toISOString()}\n`);
      if (step === 'baseline') {
        await openFaceTime();
        await wait(SETTLE_MS);
      }
      const recorded = new Promise((resolve) => {
        const child = spawn(helperPath, ['--seconds', String(STEPS[step])], {
          stdio: ['ignore', output, output],
          // Reading the pictures afterwards can take minutes; this only
          // stops a hung helper.
          timeout: (STEPS[step] + 420) * 1000,
        });
        child.on('error', () => resolve(-1));
        child.on('close', resolve);
      });
      let dialFailed = false;
      if (step === 'outgoing') {
        await wait(SETTLE_MS);
        try {
          await dial(number);
          fs.writeSync(output, '\n=== Cortex dialed from Spotlight\n');
        } catch (error) {
          dialFailed = true;
          fs.writeSync(output, `\n=== Cortex could not dial: ${error.code ?? 'unknown'}\n`);
        }
      }
      const code = await recorded;
      if (dialFailed) return { ok: false, code: 'dial_failed', ...status(), running: null };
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

/**
 * The first missing permission, after asking macOS for it and opening its
 * settings page; null when the recorder has both.
 */
async function missingPermission({ systemPreferences, shell, helperPath, spawn = spawnDefault }) {
  if (!systemPreferences.isTrustedAccessibilityClient(true)) {
    await shell.openExternal(`${SETTINGS}Accessibility`);
    return 'need_accessibility';
  }
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return null;
  // A one second run makes macOS add Cortex to the Screen Recording list.
  await new Promise((resolve) => {
    const child = spawn(helperPath, ['--seconds', '1'], { stdio: 'ignore', timeout: 30_000 });
    child.on('error', resolve);
    child.on('close', resolve);
  });
  await shell.openExternal(`${SETTINGS}ScreenCapture`);
  return 'need_screen';
}

/** The IPC surface of the card, kept out of main.js. */
function registerCallUiProbeIpc({
  ipcMain, isTrusted, shell, systemPreferences, BrowserWindow, dial, helperPath, logDirectory,
}) {
  const supported = callUiProbeSupported();
  const probe = createCallUiProbe({ helperPath, logDirectory, dial });
  ipcMain.handle('local-concierge:ui-probe', async (event, action, step, phone) => {
    if (!isTrusted(event) || !supported) return { supported: false };
    if (action === 'run') {
      const missing = await missingPermission({ systemPreferences, shell, helperPath });
      if (missing) return { supported, ...probe.status(), ok: false, code: missing };
      const result = await probe.run(step, phone);
      // FaceTime or Spotlight took the front; bring the instructions back.
      BrowserWindow.fromWebContents(event.sender)?.show();
      if (result.ok && result.steps.every((entry) => entry.done)) shell.showItemInFolder(probe.file());
      return { supported, ...result };
    }
    if (action === 'reveal' && probe.file()) shell.showItemInFolder(probe.file());
    return { supported, ...probe.status() };
  });
}

module.exports = {
  STEPS, callUiProbeSupported, createCallUiProbe, missingPermission, registerCallUiProbeIpc,
};

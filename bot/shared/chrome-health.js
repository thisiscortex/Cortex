// Makes sure the Chrome for Testing build that whatsapp-web.js launches can
// actually start, and repairs it once when it cannot.
//
// Puppeteer downloads Chrome during the support-runtime install. If that
// download or unzip is interrupted, the cache keeps a folder that has the main
// executable but not the rest of the app (on macOS the Framework is missing and
// launch fails with a dlopen error). Puppeteer only checks that the executable
// exists, so it treats the half-installed folder as complete and never
// downloads it again. We probe the executable, and when it cannot start we
// delete that one build folder and let puppeteer download it again.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const PROBE_TIMEOUT_MS = 30_000;
const INSTALL_TIMEOUT_MS = 15 * 60_000;
const OUTPUT_LIMIT = 8_000;
const BUILD_FOLDER = /^[a-z0-9_]+-[0-9][0-9.]*$/;

class ChromeSetupError extends Error {}

function run(command, args, timeoutMs) {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, output: output.trim() });
    };
    const append = (chunk) => {
      output = (output + chunk.toString()).slice(-OUTPUT_LIMIT);
    };
    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    } catch (error) {
      resolve({ code: null, error, output: '' });
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ code: null, error: new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`) });
    }, timeoutMs);
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.once('error', (error) => finish({ code: null, error }));
    child.once('close', (code) => finish({ code }));
  });
}

/**
 * The puppeteer that whatsapp-web.js itself loads, and the browser installer it
 * ships with, so the check and the repair use the same build and cache folder.
 *
 * This runs in-process on purpose: the puppeteer CLI parses its arguments with
 * yargs, which mistakes Cortex's Electron-as-node runtime for a bundled
 * Electron app, drops the command, and exits 0 without installing anything.
 */
function defaultPuppeteer() {
  const fromWhatsApp = createRequire(require.resolve('whatsapp-web.js'));
  const puppeteer = fromWhatsApp('puppeteer');
  const browsers = createRequire(fromWhatsApp.resolve('puppeteer'))('@puppeteer/browsers');
  return {
    executablePath: () => puppeteer.executablePath(),
    install: ({ buildId, platform, cacheDir }) => browsers.install({
      browser: browsers.Browser.CHROME, buildId, platform, cacheDir,
    }),
  };
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function describeError(error) {
  const cause = error?.cause instanceof Error ? ` (${error.cause.message})` : '';
  return `${error?.message || error}${cause}`;
}

/**
 * The cache folder of one Chrome build: `<cache>/chrome/<platform>-<buildId>`.
 * Returns null when the executable does not sit in that layout, so a custom
 * PUPPETEER_EXECUTABLE_PATH or an unexpected path is never deleted.
 */
function buildFolderOf(executablePath) {
  let dir = path.dirname(path.resolve(executablePath));
  while (path.dirname(dir) !== dir) {
    const parent = path.dirname(dir);
    if (path.basename(parent) === 'chrome' && BUILD_FOLDER.test(path.basename(dir))) return dir;
    dir = parent;
  }
  return null;
}

/**
 * Resolves when Chrome starts; throws ChromeSetupError with a message meant
 * for the user when it cannot be repaired.
 */
async function ensureChromeReady({
  log = console.log,
  onRepair = () => {},
  puppeteer = null,
} = {}) {
  // An explicit executable belongs to whoever set it; don't download or delete.
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return;
  const api = puppeteer || defaultPuppeteer();
  const executable = api.executablePath();

  const probe = async () => {
    if (!fs.existsSync(executable)) return { ok: false, detail: 'not installed' };
    // chrome.exe ignores --version on Windows and opens a real browser window
    // that never exits, so probe with a headless page load there instead.
    const args = process.platform === 'win32'
      ? ['--headless=new', '--disable-gpu', '--no-sandbox', '--dump-dom', 'about:blank']
      : ['--version'];
    const result = await run(executable, args, PROBE_TIMEOUT_MS);
    return { ok: result.code === 0, detail: result.error?.message || result.output || `exit ${result.code}` };
  };

  const first = await probe();
  if (first.ok) return;

  log(`Chrome at ${executable} cannot start: ${first.detail}`);
  const folder = buildFolderOf(executable);
  if (!folder) {
    throw new ChromeSetupError('WhatsApp\'s built-in Chrome cannot start. Reinstall Cortex, then press Play again.');
  }
  const name = path.basename(folder);
  const split = name.indexOf('-');
  const target = {
    platform: name.slice(0, split),
    buildId: name.slice(split + 1),
    cacheDir: path.dirname(path.dirname(folder)),
  };
  log(`Removing ${folder} and downloading Chrome ${target.buildId} again (about 150 MB)…`);
  onRepair('started');
  let second;
  try {
    fs.rmSync(folder, { recursive: true, force: true });
    try {
      await withTimeout(api.install(target), INSTALL_TIMEOUT_MS, 'Chrome download');
    } catch (error) {
      log(`Chrome install failed: ${describeError(error)}`);
      throw new ChromeSetupError(
        'WhatsApp could not download its built-in Chrome. Check your internet connection, then press Play again.',
      );
    }
    second = await probe();
  } finally {
    onRepair('finished');
  }
  if (!second.ok) {
    log(`Chrome still cannot start after repair: ${second.detail}`);
    throw new ChromeSetupError('WhatsApp\'s built-in Chrome cannot start even after a fresh download. Reinstall Cortex, then press Play again.');
  }
  log('Chrome repaired.');
}

module.exports = { ensureChromeReady, ChromeSetupError, buildFolderOf };

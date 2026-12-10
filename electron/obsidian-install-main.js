'use strict';

// Detects whether Obsidian is installed and, when it isn't, downloads the
// official installer for the current OS and installs it — entirely inside the
// app, so the Knowledge Graph "Open in Obsidian" button can self-heal.
//
// The installer is always fetched from Obsidian's own GitHub release assets.
// We resolve the latest version by following the `/releases/latest` redirect
// (a plain HTTPS request, no rate-limited API) and only ever construct download
// URLs from a strictly validated semver, pinned to GitHub-owned hosts.

const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const LATEST_REDIRECT_URL = 'https://github.com/obsidianmd/obsidian-releases/releases/latest';
const DOWNLOAD_HOST_SUFFIXES = ['.github.com', '.githubusercontent.com'];
const DOWNLOAD_HOSTS = ['github.com'];
const MAX_INSTALLER_BYTES = 500 * 1024 * 1024; // Obsidian installers are ~100MB.
const MAX_REDIRECTS = 6;
const REQUEST_TIMEOUT_MS = 30_000;
// After a Windows silent install we poll for the installed binary to appear.
const WINDOWS_INSTALL_POLL_MS = 90_000;
const WINDOWS_INSTALL_POLL_INTERVAL_MS = 1_000;

function macAppPaths() {
  return [
    '/Applications/Obsidian.app',
    path.join(os.homedir(), 'Applications', 'Obsidian.app'),
  ];
}

function windowsExePaths() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
  return [
    // Newer Obsidian installers default to %LOCALAPPDATA%\Programs\Obsidian.
    path.join(localAppData, 'Programs', 'Obsidian', 'Obsidian.exe'),
    path.join(localAppData, 'Obsidian', 'Obsidian.exe'),
    path.join(programFiles, 'Obsidian', 'Obsidian.exe'),
  ];
}

function linuxBinPaths() {
  return ['/usr/bin/obsidian', '/usr/local/bin/obsidian', '/opt/Obsidian/obsidian', '/snap/bin/obsidian'];
}

function installedInstallPath() {
  const candidates =
    process.platform === 'darwin' ? macAppPaths()
    : process.platform === 'win32' ? windowsExePaths()
    : linuxBinPaths();
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* unreadable path, keep looking */
    }
  }
  return null;
}

function isObsidianInstalled() {
  return installedInstallPath() != null;
}

// Follows a single redirect hop, returning the parsed Location without
// downloading the body. Used to resolve the latest release tag cheaply.
function fetchRedirectLocation(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      headers: { 'User-Agent': 'Cortex Obsidian Installer' },
      timeout: REQUEST_TIMEOUT_MS,
    }, (response) => {
      const { statusCode, headers } = response;
      response.resume(); // Drain so the socket can be reused/closed.
      if (statusCode && statusCode >= 300 && statusCode < 400 && headers.location) {
        resolve(headers.location);
        return;
      }
      reject(new Error(`Unexpected status resolving latest Obsidian release: ${statusCode}`));
    });
    request.on('error', reject);
    request.on('timeout', () => {
      request.destroy();
      reject(new Error('Timed out resolving the latest Obsidian release.'));
    });
  });
}

async function resolveLatestVersion() {
  const location = await fetchRedirectLocation(LATEST_REDIRECT_URL);
  const match = /\/tag\/v(\d+\.\d+\.\d+)(?:$|[/?#])/.exec(location);
  if (!match) throw new Error('Could not determine the latest Obsidian version.');
  return match[1];
}

function assetForPlatform(version) {
  if (process.platform === 'darwin') return { file: `Obsidian-${version}.dmg`, kind: 'dmg' };
  if (process.platform === 'win32') return { file: `Obsidian-${version}.exe`, kind: 'exe' };
  return null;
}

function isAllowedDownloadHost(hostname) {
  const host = hostname.toLowerCase();
  return DOWNLOAD_HOSTS.includes(host) || DOWNLOAD_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

// Streams a GitHub release asset to `destFile`, following redirects across
// GitHub-owned hosts only and reporting byte progress via onProgress.
function downloadAsset(url, destFile, onProgress) {
  return new Promise((resolve, reject) => {
    const attempt = (currentUrl, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch {
        reject(new Error('Malformed Obsidian download URL.'));
        return;
      }
      if (parsed.protocol !== 'https:') {
        reject(new Error('Obsidian download must use HTTPS.'));
        return;
      }
      if (!isAllowedDownloadHost(parsed.hostname)) {
        reject(new Error(`Refusing to download Obsidian from unexpected host: ${parsed.hostname}`));
        return;
      }
      const request = https.get(currentUrl, {
        headers: { 'User-Agent': 'Cortex Obsidian Installer' },
        timeout: REQUEST_TIMEOUT_MS,
      }, (response) => {
        const { statusCode, headers } = response;
        if (statusCode && statusCode >= 300 && statusCode < 400 && headers.location) {
          response.resume();
          if (redirectsLeft <= 0) {
            reject(new Error('Too many redirects downloading Obsidian.'));
            return;
          }
          attempt(new URL(headers.location, currentUrl).toString(), redirectsLeft - 1);
          return;
        }
        if (statusCode !== 200) {
          response.resume();
          reject(new Error(`Obsidian download failed with status ${statusCode}.`));
          return;
        }
        const total = Number(headers['content-length']) || 0;
        if (total && total > MAX_INSTALLER_BYTES) {
          response.destroy();
          reject(new Error('Obsidian installer is unexpectedly large; aborting.'));
          return;
        }
        let received = 0;
        const out = fs.createWriteStream(destFile);
        const fail = (err) => {
          response.destroy();
          out.destroy();
          reject(err);
        };
        response.on('data', (chunk) => {
          received += chunk.length;
          if (received > MAX_INSTALLER_BYTES) {
            fail(new Error('Obsidian installer exceeded the size limit; aborting.'));
            return;
          }
          if (onProgress) onProgress({ received, total });
        });
        response.on('error', fail);
        out.on('error', fail);
        out.on('finish', () => out.close((err) => (err ? reject(err) : resolve())));
        response.pipe(out);
      });
      request.on('error', reject);
      request.on('timeout', () => {
        request.destroy();
        reject(new Error('Obsidian download timed out.'));
      });
    };
    attempt(url, MAX_REDIRECTS);
  });
}

function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

// Parses the `/Volumes/...` mount point out of `hdiutil attach` output. With
// `-plist` the mount point is the `<string>` following a `mount-point` key;
// we also handle the plain tab-delimited listing as a fallback.
function parseHdiutilMountPoint(stdout) {
  const plistMatch = /<key>mount-point<\/key>\s*<string>([^<]*\/Volumes\/[^<]*)<\/string>/.exec(stdout);
  if (plistMatch) return plistMatch[1].trim();
  const lines = stdout.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const idx = lines[i].indexOf('/Volumes/');
    if (idx !== -1) return lines[i].slice(idx).trim();
  }
  return null;
}

async function installDmg(dmgPath, onPhase) {
  onPhase('mount');
  // `-plist` prints a machine-readable listing that reliably includes the mount
  // point — unlike `-quiet`, which suppresses stdout entirely.
  const { stdout } = await run('hdiutil', ['attach', '-nobrowse', '-plist', dmgPath]);
  const mountPoint = parseHdiutilMountPoint(stdout);
  if (!mountPoint) throw new Error('Could not locate the mounted Obsidian volume.');
  try {
    const appName = fs
      .readdirSync(mountPoint)
      .find((entry) => entry.toLowerCase().endsWith('.app'));
    if (!appName) throw new Error('No Obsidian.app found inside the disk image.');
    const sourceApp = path.join(mountPoint, appName);

    onPhase('copy');
    // Prefer the system-wide /Applications; fall back to the always-writable
    // per-user ~/Applications when that copy is denied.
    const destinations = ['/Applications', path.join(os.homedir(), 'Applications')];
    let lastError = null;
    for (const destDir of destinations) {
      try {
        fs.mkdirSync(destDir, { recursive: true });
        const destApp = path.join(destDir, appName);
        await run('rm', ['-rf', destApp]).catch(() => {});
        await run('cp', ['-R', sourceApp, destDir]);
        return path.join(destDir, appName);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('Failed to copy Obsidian into Applications.');
  } finally {
    onPhase('cleanup');
    await run('hdiutil', ['detach', mountPoint, '-quiet']).catch(() => {});
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function installExe(exePath, onPhase) {
  onPhase('run-installer');
  // Obsidian ships an NSIS installer; `/S` performs a silent per-user install.
  const child = spawn(exePath, ['/S'], { detached: true, stdio: 'ignore' });
  child.unref();

  onPhase('waiting');
  const deadline = Date.now() + WINDOWS_INSTALL_POLL_MS;
  while (Date.now() < deadline) {
    const installed = installedInstallPath();
    if (installed) return installed;
    await delay(WINDOWS_INSTALL_POLL_INTERVAL_MS);
  }
  throw new Error('Obsidian installation did not complete in time. Finish the installer, then try again.');
}

function createObsidianInstallController({ ipcMain, shell, getMainWindow }) {
  let installing = false;

  const sendProgress = (payload) => {
    const window = getMainWindow?.();
    if (window && !window.isDestroyed()) {
      window.webContents.send('obsidian:install-progress', payload);
    }
  };

  ipcMain.handle('obsidian:status', () => ({
    installed: isObsidianInstalled(),
    platform: process.platform,
    supported: process.platform === 'darwin' || process.platform === 'win32',
  }));

  ipcMain.handle('obsidian:install', async () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32') {
      // No supported unattended installer path; point the user at the download.
      await shell.openExternal('https://obsidian.md/download');
      return { installed: isObsidianInstalled(), unsupported: true };
    }
    if (isObsidianInstalled()) return { installed: true, alreadyInstalled: true };
    if (installing) return { installed: false, busy: true };

    installing = true;
    let installerPath = null;
    try {
      sendProgress({ phase: 'resolving' });
      const version = await resolveLatestVersion();
      const asset = assetForPlatform(version);
      if (!asset) throw new Error('No Obsidian installer is available for this platform.');

      const url = `https://github.com/obsidianmd/obsidian-releases/releases/download/v${version}/${asset.file}`;
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-obsidian-'));
      installerPath = path.join(tmpDir, asset.file);

      sendProgress({ phase: 'download', received: 0, total: 0, version });
      await downloadAsset(url, installerPath, ({ received, total }) => {
        sendProgress({
          phase: 'download',
          received,
          total,
          percent: total ? Math.round((received / total) * 100) : null,
          version,
        });
      });

      sendProgress({ phase: 'installing', version });
      if (asset.kind === 'dmg') {
        await installDmg(installerPath, (phase) => sendProgress({ phase, version }));
      } else {
        await installExe(installerPath, (phase) => sendProgress({ phase, version }));
      }

      sendProgress({ phase: 'done', version });
      return { installed: isObsidianInstalled(), version };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendProgress({ phase: 'error', message });
      return { installed: false, error: message };
    } finally {
      installing = false;
      if (installerPath) {
        fs.rm(path.dirname(installerPath), { recursive: true, force: true }, () => {});
      }
    }
  });

  return {
    dispose() {
      ipcMain.removeHandler('obsidian:status');
      ipcMain.removeHandler('obsidian:install');
    },
  };
}

module.exports = { createObsidianInstallController, isObsidianInstalled, installedInstallPath };

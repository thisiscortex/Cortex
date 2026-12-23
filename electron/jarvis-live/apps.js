'use strict';

// Opens an installed application by the name a person would say, without looking for its icon.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');

const run = promisify(execFile);
const APP_FOLDERS = ['/Applications', '/System/Applications', path.join(os.homedir(), 'Applications')];
const EXTRA_APPS = ['/System/Library/CoreServices/Finder.app'];
const POWERSHELL = process.env.SystemRoot
  ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  : 'powershell.exe';
const START_APPS_COMMAND = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; @(Get-StartApps | Select-Object Name,AppID) | ConvertTo-Json -Compress';

/** Every .app in the usual folders and one level of subfolders (Utilities, vendor folders). */
function listApps({ folders = APP_FOLDERS, extra = EXTRA_APPS, readdir = (dir) => fs.readdirSync(dir, { withFileTypes: true }) } = {}) {
  const apps = [];
  const visit = (folder, deeper) => {
    let entries;
    try { entries = readdir(folder); } catch { return; }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.name.endsWith('.app')) apps.push({ name: entry.name.slice(0, -4), path: full });
      else if (deeper && entry.isDirectory()) visit(full, false);
    }
  };
  folders.forEach((folder) => visit(folder, true));
  for (const full of extra) apps.push({ name: path.basename(full, '.app'), path: full });
  return apps;
}

const plain = (text) => String(text).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Exact name, then "chrome" for "Google Chrome", then a prefix, then initials ("vs code"). */
function matchApp(query, apps) {
  const wanted = plain(query).replace(/ app$/, '');
  if (!wanted) return null;
  const squeezed = wanted.replace(/ /g, '');
  const rank = (app) => {
    const name = plain(app.name);
    if (name === wanted || name.replace(/ /g, '') === squeezed) return 4;
    const words = name.split(' ');
    if (` ${name} `.includes(` ${wanted} `)) return 3;
    if (name.startsWith(wanted)) return 2;
    const short = words.slice(0, -1).map((word) => word[0]).join('') + words.at(-1);
    return words.length > 2 && short === squeezed ? 1 : 0;
  };
  return apps
    .map((app) => ({ app, score: rank(app) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.app.name.length - b.app.name.length)[0]?.app ?? null;
}

async function bundleIdOf(appPath) {
  const plist = path.join(appPath, 'Contents', 'Info.plist');
  return (await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist])).stdout.trim();
}

const launchApp = (appPath) => run('/usr/bin/open', [appPath]);

/** Windows Start-menu applications, including packaged apps and registered Win32 shortcuts. */
async function listWindowsApps({ execute = run } = {}) {
  const { stdout } = await execute(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', START_APPS_COMMAND], {
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  let rows;
  try { rows = JSON.parse(stdout || '[]'); } catch { throw new Error('Windows returned an invalid installed-app list.'); }
  return (Array.isArray(rows) ? rows : [rows])
    .filter((row) => typeof row?.Name === 'string' && typeof row?.AppID === 'string')
    .map((row) => ({ name: row.Name.trim(), id: row.AppID.trim() }))
    .filter((app) => app.name && app.id);
}

function launchWindowsApp(appId, { spawnProcess = spawn } = {}) {
  return new Promise((resolve, reject) => {
    // Explorer often exits with code 1 after successfully handing the shell URI
    // to the registered app. The successful spawn is the reliable boundary;
    // open_app separately waits for the actual app window before reporting done.
    const child = spawnProcess('explorer.exe', [`shell:AppsFolder\\${appId}`], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref?.();
      resolve();
    });
  });
}

const windowsAppName = (value) => plain(value).replace(/ exe$/, '');
const isProtectedWindowsApp = (app) => {
  const identity = `${app?.name || ''} ${app?.id || ''}`;
  return /(?:cortex|web3intelligence|windows security|securityhealth|credential manager|credentialui|control panel|systemsettings|system settings|windows settings|logonui|consent\.exe)/i.test(identity);
};

const matchesWindowsWindow = (app, window) => {
  const wanted = windowsAppName(app?.name);
  const actual = windowsAppName(window?.app);
  return Boolean(wanted && actual && (actual === wanted || actual.includes(wanted) || wanted.includes(actual)));
};

module.exports = {
  listApps, matchApp, bundleIdOf, launchApp,
  listWindowsApps, launchWindowsApp, isProtectedWindowsApp, matchesWindowsWindow,
};

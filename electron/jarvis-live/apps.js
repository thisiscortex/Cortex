'use strict';

// Opens a macOS application by the name a person would say, without looking for its icon.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');

const run = promisify(execFile);
const APP_FOLDERS = ['/Applications', '/System/Applications', path.join(os.homedir(), 'Applications')];
const EXTRA_APPS = ['/System/Library/CoreServices/Finder.app'];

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

module.exports = { listApps, matchApp, bundleIdOf, launchApp };

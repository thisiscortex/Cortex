// Managed by Cortex Builder: what the App Store package knows about the app it
// installs. app.json is written when the package is built.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadApp() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  const bundleName = app.bundleName;
  if (typeof bundleName !== 'string' || !bundleName.endsWith('.app') || bundleName.includes('/') || bundleName.startsWith('.')) {
    throw new Error('app.json does not name an app bundle');
  }
  const bundle = path.join(ROOT, 'vendor', bundleName);
  return { ...app, bundle, executable: path.join(bundle, 'Contents', 'MacOS', bundleName.slice(0, -'.app'.length)) };
}

/** Processes started from this install: the app and its helpers. */
export function ownedProcesses(app) {
  // Without a UTF-8 locale ps escapes accented names, and no path would match.
  const listing = spawnSync('/bin/ps', ['-Axww', '-o', 'pid=,command='], { encoding: 'utf8', env: { LC_ALL: 'en_US.UTF-8' }, maxBuffer: 16 * 1024 * 1024 });
  if (listing.status !== 0) return [];
  const roots = [app.bundle, safeRealpath(app.bundle)].map((value) => `${value.normalize('NFC')}/Contents/`);
  return listing.stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) return [];
    const command = match[2].normalize('NFC');
    return roots.some((root) => command.startsWith(root)) ? [{ pid: Number(match[1]), command }] : [];
  });
}

export const isRunning = (app) => ownedProcesses(app).some((entry) => entry.command.startsWith(`${app.executable.normalize('NFC')}`)
  || entry.command.startsWith(`${safeRealpath(app.executable).normalize('NFC')}`));

function safeRealpath(value) {
  try { return fs.realpathSync(value); } catch { return value; }
}

/** `open` hands its environment to the app. ELECTRON_RUN_AS_NODE, which Cortex
 *  runs this service with, would start the app as a bare Node process. */
function launchEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:ELECTRON_|NODE_|CORTEX_|MINIAPP_|CLAUDE|ANTHROPIC_|CODEX_|npm_)/.test(key)) delete env[key];
  }
  return env;
}

/** Opens the installed app, or brings it to the front when it is running. */
export function openApp(app) {
  // -n for a first start: another copy with the same bundle id (the DMG's, in
  // /Applications) must not be activated in place of this install.
  const args = isRunning(app) ? [app.bundle] : ['-n', app.bundle];
  const result = spawnSync('/usr/bin/open', args, { encoding: 'utf8', env: launchEnv(), timeout: 8_000 });
  if (result.status !== 0) throw new Error((result.stderr || 'macOS could not open the app').trim());
}

export async function stopOwned(app) {
  const signal = (name) => {
    for (const { pid } of ownedProcesses(app)) {
      try { process.kill(pid, name); } catch { /* already gone */ }
    }
  };
  signal('SIGTERM');
  const deadline = Date.now() + 8_000;
  while (ownedProcesses(app).length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200));
  signal('SIGKILL');
}

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CORTEX_DATA_DIR } from './paths';
import { loadSettings } from './settings';

/**
 * In-app "Uninstall Cortex…": hands off to the uninstaller the support bundle
 * installed in the data dir (uninstall.sh / uninstall.ps1). The script, not
 * this module, decides what is removed — it reads install-footprint.tsv,
 * quits the app, and deletes only what the installer owns — so the button and
 * the terminal command behave the same.
 */

export const APP_UNINSTALL_INTENT_HEADER = 'x-cortex-app-uninstall';
export const APP_UNINSTALL_INTENT_VALUE = '1';

export type AppUninstallUnsupportedReason = 'not-packaged' | 'unsupported-platform' | 'script-missing';

export interface AppUninstallInfo {
  supported: boolean;
  reason?: AppUninstallUnsupportedReason;
  platform: NodeJS.Platform;
  product: string;
  appPath: string | null;
  dataDir: string;
  /** App Store products still installed; their own uninstall can remove what they placed outside Cortex. */
  installedApps: string[];
}

export interface AppUninstallStart {
  started: true;
  logPath: string;
}

interface PackagedApp {
  product: string;
  appPath: string;
}

/**
 * The packaged Electron main passes its own executable as CORTEX_NODE_BIN (see
 * startServer in electron/main.js); development servers never get it. That is
 * also the only trustworthy source for which bundle this server belongs to.
 */
export function packagedApp(
  execPath = process.env.CORTEX_NODE_BIN || '',
  platform: NodeJS.Platform = process.platform,
): PackagedApp | null {
  if (!execPath || !(platform === 'win32' ? path.win32 : path.posix).isAbsolute(execPath)) return null;
  if (platform === 'darwin') {
    const match = /^(.*\/([^/]+)\.app)\/Contents\/MacOS\/([^/]+)$/.exec(execPath);
    if (!match || match[2] !== match[3]) return null;
    return { product: match[2], appPath: match[1] };
  }
  if (platform === 'win32') {
    const exe = path.win32.basename(execPath);
    if (!/\.exe$/i.test(exe)) return null;
    return { product: exe.replace(/\.exe$/i, ''), appPath: path.win32.dirname(execPath) };
  }
  return null;
}

function scriptName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'uninstall.ps1' : 'uninstall.sh';
}

function installedAppStoreProducts(): string[] {
  try {
    return Object.entries(loadSettings().installedProducts || {})
      .filter(([, installed]) => installed === true)
      .map(([id]) => id)
      .sort();
  } catch {
    return [];
  }
}

export function readAppUninstallInfo(
  options: { execPath?: string; platform?: NodeJS.Platform; dataDir?: string } = {},
): AppUninstallInfo {
  const platform = options.platform ?? process.platform;
  const dataDir = options.dataDir ?? CORTEX_DATA_DIR;
  const app = packagedApp(options.execPath ?? (process.env.CORTEX_NODE_BIN || ''), platform);
  const base = {
    platform,
    product: app?.product ?? path.basename(dataDir),
    appPath: app?.appPath ?? null,
    dataDir,
    installedApps: installedAppStoreProducts(),
  };
  if (platform !== 'darwin' && platform !== 'win32') return { ...base, supported: false, reason: 'unsupported-platform' };
  if (!app) return { ...base, supported: false, reason: 'not-packaged' };
  if (!fs.existsSync(path.join(dataDir, scriptName(platform)))) return { ...base, supported: false, reason: 'script-missing' };
  return { ...base, supported: true };
}

function uninstallLogPath(product: string, platform: NodeJS.Platform): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Logs') : os.tmpdir();
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${product} Uninstall ${stamp}.log`);
}

/**
 * Starts the uninstaller detached from this server, which the script stops
 * along with the rest of the app. The script is copied out of the data dir
 * first so removing that dir never pulls the file from under the interpreter.
 */
export function startAppUninstall(
  { keepData }: { keepData: boolean },
  options: { execPath?: string; platform?: NodeJS.Platform; dataDir?: string } = {},
): AppUninstallStart {
  const info = readAppUninstallInfo(options);
  if (!info.supported || !info.appPath) {
    throw Object.assign(new Error(`Uninstall is not available here (${info.reason}).`), { status: 409 });
  }
  const platform = info.platform;
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-uninstall-'));
  const script = path.join(stage, scriptName(platform));
  fs.copyFileSync(path.join(info.dataDir, scriptName(platform)), script);
  const logPath = uninstallLogPath(info.product, platform);
  const log = fs.openSync(logPath, 'a', 0o600);

  // A minimal environment: provider and Electron variables of this app must
  // not leak into the uninstaller.
  const env: Record<string, string | undefined> = {
    HOME: os.homedir(),
    USER: process.env.USER || os.userInfo().username,
    LOGNAME: process.env.LOGNAME || os.userInfo().username,
    TMPDIR: os.tmpdir(),
    LANG: process.env.LANG || 'en_US.UTF-8',
    CORTEX_DATA_DIR: info.dataDir,
  };
  let command: string;
  let args: string[];
  if (platform === 'win32') {
    Object.assign(env, {
      USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
      TEMP: process.env.TEMP, TMP: process.env.TMP, SystemRoot: process.env.SystemRoot, OS: process.env.OS,
      PATH: process.env.PATH,
    });
    for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
    // Resolve the inbox host from SystemRoot instead of trusting PATH. The
    // packaged handoff must not be redirected to a shim.
    command = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Yes', '-Product', info.product];
    if (keepData) args.push('-KeepData');
  } else {
    env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    command = '/bin/bash';
    args = [script, '--yes', '--product', info.product];
    if (keepData) args.push('--keep-data');
  }
  let logClosed = false;
  const closeLog = () => {
    if (logClosed) return;
    logClosed = true;
    fs.closeSync(log);
  };
  try {
    const child = spawn(command, args, {
      cwd: stage,
      env: env as NodeJS.ProcessEnv,
      // Windows processes already have independent lifetimes. Bun's detached
      // process-group path can acknowledge the spawn without ever executing
      // inbox PowerShell, so reserve `detached` for the POSIX shell handoff.
      detached: platform !== 'win32',
      stdio: ['ignore', log, log],
      windowsHide: true,
    });
    // Bun finalizes Windows stdio handles on the asynchronous spawn event. If
    // the parent descriptor is closed immediately, the detached PowerShell
    // process may never start and leaves an empty log. Node also supports this
    // ordering, so use one deterministic handoff on both runtimes.
    child.once('spawn', closeLog);
    child.once('error', (error) => {
      closeLog();
      try { fs.appendFileSync(logPath, `Uninstaller handoff failed: ${error.message}\n`); } catch { /* best effort */ }
    });
    child.once('exit', (code) => {
      if (code && code !== 0) {
        try { fs.appendFileSync(logPath, `Uninstaller exited with code ${code}.\n`); } catch { /* best effort */ }
      }
    });
    // Bun on Windows can reap an unreferenced detached child before the inbox
    // PowerShell host has initialized. Keep the short handoff referenced there;
    // the uninstaller stops this server as part of removing the app. POSIX's
    // shell handoff remains unreferenced so the server can exit immediately.
    if (platform !== 'win32') child.unref();
  } catch (error) {
    closeLog();
    throw error;
  }
  return { started: true, logPath };
}

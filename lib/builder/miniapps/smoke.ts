// The check between building a mini app and uploading it. A project can declare
// everything Builder asks for and still package a window with nothing in it, so
// the built Mac app is looked into (dist/index.html and what it loads are inside
// it) and then started once, off the user's profile, until it shows something.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MINIAPP_CLI_SDK_PACKAGE } from '../../installed-apps/cli-sdk-source';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import WebSocket from 'ws';
import { MINI_APP_CHECK_FAILED } from './fix-request';
import { MINI_APP_OUTPUT_DIRS, type MiniAppRuntime } from './kit';
import { miniAppArchiveFs, removeWindowsMiniAppProfile, stopWindowsMiniApp, windowsMiniAppEnv, windowsMiniAppExecutable, windowsMiniAppHasWindow } from './windows-local';

const LAUNCH_TIMEOUT_MS = 30_000;
const POLL_MS = 500;
const OUTPUT_TAIL = 800;
const ASAR_HEADER_MAX = 32 * 1024 * 1024;
const ENTRY = 'dist/index.html';

export class MiniAppCheckError extends Error {
  constructor(reason: string) { super(`${MINI_APP_CHECK_FAILED}: ${reason}`); }
}

interface AsarNode {
  files?: Record<string, AsarNode>;
  offset?: string;
  size?: number;
  unpacked?: boolean;
}

/** Reads files out of an app.asar without unpacking it. */
function openAsar(file: string) {
  const archiveFs = miniAppArchiveFs();
  const fd = archiveFs.openSync(file, 'r');
  const read = (length: number, position: number) => {
    const buffer = Buffer.alloc(length);
    archiveFs.readSync(fd, buffer, 0, length, position);
    return buffer;
  };
  const sizes = read(16, 0);
  const headerSize = sizes.readUInt32LE(4);
  const jsonLength = sizes.readUInt32LE(12);
  if (jsonLength > ASAR_HEADER_MAX) throw new MiniAppCheckError('the packaged archive cannot be read');
  const root = JSON.parse(read(jsonLength, 16).toString('utf8')) as AsarNode;
  const find = (relative: string) => relative.split('/').reduce<AsarNode | undefined>((node, part) => node?.files?.[part], root);
  return {
    has: (relative: string) => { const node = find(relative); return Boolean(node && !node.files); },
    text: (relative: string) => {
      const node = find(relative);
      if (!node || node.files) return null;
      if (node.unpacked) return archiveFs.readFileSync(path.join(`${file}.unpacked`, relative), 'utf8');
      return read(node.size ?? 0, 8 + headerSize + Number(node.offset)).toString('utf8');
    },
    close: () => archiveFs.closeSync(fd),
  };
}

/** The relative scripts and stylesheets a page loads: without them it renders blank or broken. */
export function miniAppPageAssets(html: string): string[] {
  const markup = html.replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1');
  const found: string[] = [];
  for (const [tag, name] of markup.matchAll(/<(script|link)\b[^>]*>/gi)) {
    if (name.toLowerCase() === 'link' && !/\brel\s*=\s*["']?(?:stylesheet|modulepreload)\b/i.test(tag)) continue;
    const match = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const value = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').split(/[?#]/)[0].trim();
    // Absolute and remote addresses depend on how the app serves itself; starting it settles those.
    if (value && !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(value)) found.push(value);
  }
  return found;
}

/** `dist/index.html` and every relative script and stylesheet it names must be inside the package. */
export function checkMiniAppArchive(archive: string): void {
  if (!fs.existsSync(archive)) throw new MiniAppCheckError('the built app has no app.asar');
  const asar = openAsar(archive);
  try {
    const manifest = asar.text('package.json');
    if (manifest && JSON.parse(manifest).dependencies?.[MINIAPP_CLI_SDK_PACKAGE] && !asar.has(`node_modules/${MINIAPP_CLI_SDK_PACKAGE}/index.mjs`)) {
      throw new MiniAppCheckError(`${MINIAPP_CLI_SDK_PACKAGE} is not in the packaged app, so its AI could not reach the CLI.`);
    }
    const html = asar.text(ENTRY);
    if (html === null) throw new MiniAppCheckError(`${ENTRY} is not in the packaged app. cortex:build must write it.`);
    const missing = miniAppPageAssets(html).filter((asset) => {
      let decoded = asset;
      try { decoded = decodeURIComponent(asset); } catch { /* checked as written */ }
      return !asar.has(path.posix.join('dist', decoded));
    });
    if (missing.length) throw new MiniAppCheckError(`${ENTRY} loads files that are not in the packaged app: ${missing.slice(0, 5).join(', ')}. cortex:build must copy them into dist/.`);
  } finally {
    asar.close();
  }
}

/** True once the page shows text or something with a size and a look of its own. */
const SHOWS_SOMETHING = `(() => {
  if (location.protocol === 'chrome-error:' || document.readyState !== 'complete' || !document.body) return false;
  if (document.body.innerText.trim()) return true;
  return [...document.body.querySelectorAll('*')].some((element) => {
    const box = element.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) return false;
    if (/^(canvas|img|svg|video|input|button|textarea|select|iframe|webview)$/i.test(element.tagName)) return true;
    const style = getComputedStyle(element);
    return style.backgroundImage !== 'none' || !['transparent', 'rgba(0, 0, 0, 0)'].includes(style.backgroundColor);
  });
})()`;

function evaluate(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const done = (value: boolean) => { clearTimeout(timer); socket.terminate(); resolve(value); };
    const timer = setTimeout(() => done(false), 3_000);
    socket.on('error', () => done(false));
    socket.on('open', () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: SHOWS_SOMETHING, returnByValue: true } })));
    socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as { id?: number; result?: { result?: { value?: unknown } } };
      if (message.id === 1) done(message.result?.result?.value === true);
    });
  });
}

async function anyPageShows(port: number): Promise<{ pages: number; shows: boolean }> {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3_000) })).json() as { type: string; webSocketDebuggerUrl?: string }[];
    const pages = targets.filter((target) => target.type === 'page' && target.webSocketDebuggerUrl);
    for (const page of pages) if (await evaluate(page.webSocketDebuggerUrl!)) return { pages: pages.length, shows: true };
    return { pages: pages.length, shows: false };
  } catch {
    return { pages: 0, shows: false };
  }
}

/** Nothing of Cortex's own environment, and no GitHub token, reaches the app. */
function appEnv(): NodeJS.ProcessEnv {
  if (process.platform === 'win32') return windowsMiniAppEnv();
  const env: Record<string, string> = {};
  for (const key of ['HOME', 'USER', 'LOGNAME', 'SHELL', 'PATH', 'TMPDIR', 'LANG', 'CFFIXED_USER_HOME']) {
    if (process.env[key]) env[key] = process.env[key]!;
  }
  return env as NodeJS.ProcessEnv;
}

function stop(child: ChildProcess): void {
  const kill = (signal: NodeJS.Signals) => {
    try { process.kill(-child.pid!, signal); } catch { /* already gone */ }
  };
  if (!child.pid) return;
  kill('SIGTERM');
  setTimeout(() => kill('SIGKILL'), 3_000).unref();
}

/** Starts the packaged app with a throwaway profile and waits for a window that shows something. */
export async function launchMiniApp(executable: string, options: { onSpawn?: (child: ChildProcess) => void; timeoutMs?: number } = {}): Promise<void> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-check-'));
  const child = spawn(executable, ['--remote-debugging-port=0', `--user-data-dir=${profile}`], { env: appEnv(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let port = 0;
  let failure: Error | null = null;
  const collect = (chunk: Buffer) => {
    output = `${output}${chunk}`.slice(-8_000);
    port ||= Number(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(output)?.[1] ?? 0);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  child.on('error', (error) => { failure = error; });
  options.onSpawn?.(child);
  try {
    const deadline = Date.now() + (options.timeoutMs ?? LAUNCH_TIMEOUT_MS);
    let pages = 0;
    while (Date.now() < deadline) {
      if (failure) throw failure;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new MiniAppCheckError(`the app quit right after starting. ${output.slice(-OUTPUT_TAIL).trim()}`);
      }
      if (port) {
        const seen = await anyPageShows(port);
        if (seen.shows) return;
        pages = Math.max(pages, seen.pages);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new MiniAppCheckError(pages
      ? `its window stayed empty. Check that electron/main.cjs opens ${ENTRY} and that the page renders without window.cortexApp.`
      : `no window opened. ${output.slice(-OUTPUT_TAIL).trim()}`);
  } finally {
    if (process.platform === 'win32') {
      await stopWindowsMiniApp(child);
      // Yield so child pipes/Chromium handles can close; Bun's synchronous rm
      // otherwise races those handles and masks a successful launch with EBUSY.
      await removeWindowsMiniAppProfile(profile);
    } else {
      stop(child);
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

const APP_FOLDERS = { arm64: 'mac-arm64', x64: 'mac' } as const;

function builtApp(workspace: string, arch: keyof typeof APP_FOLDERS, runtime: MiniAppRuntime): { archive: string; executable: string; bundle: string } {
  const folder = path.join(workspace, MINI_APP_OUTPUT_DIRS[runtime], APP_FOLDERS[arch]);
  const name = fs.existsSync(folder) ? fs.readdirSync(folder).find((entry) => entry.endsWith('.app')) : undefined;
  if (!name) throw new MiniAppCheckError(`the ${arch} build produced no app`);
  const bundle = path.join(folder, name);
  const contents = path.join(bundle, 'Contents');
  // The builders name the executable after the bundle.
  return { bundle, archive: path.join(contents, 'Resources', 'app.asar'), executable: path.join(contents, 'MacOS', name.slice(0, -'.app'.length)) };
}

/** An Electron bundle carries its app in app.asar; a Tauri bundle embeds it in the executable. */
export function isElectronBundle(executable: string): boolean {
  return fs.existsSync(path.join(executable, '..', '..', 'Resources', 'app.asar'));
}

const WINDOWS_OF = `ObjC.import('CoreGraphics');
const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, $.kCGNullWindowID)));
JSON.stringify(all.filter((w) => w.kCGWindowOwnerPID === __PID__ && w.kCGWindowLayer === 0).map((w) => w.kCGWindowBounds));`;

/** The sizes of the windows a process has open (needs no screen-recording permission). */
function windowsOf(pid: number): Promise<{ Width: number; Height: number }[]> {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', WINDOWS_OF.replace('__PID__', String(pid))], { timeout: 5_000 }, (error, stdout) => {
      if (error) return resolve([]);
      try { resolve(JSON.parse(stdout.trim())); } catch { resolve([]); }
    });
  });
}

const TAURI_SETTLE_MS = 2_500;

/**
 * Starts a Tauri app with a throwaway home and waits for a window of a usable size
 * that is still open a moment later. A system webview has no debugging port, so
 * what the window shows is judged from the built frontend (checkTauriFrontend).
 */
export async function launchTauriMiniApp(executable: string, options: { onSpawn?: (child: ChildProcess) => void; timeoutMs?: number } = {}): Promise<void> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-check-'));
  const child = spawn(executable, [], { env: { ...appEnv(), HOME: profile, CFFIXED_USER_HOME: profile, ...(process.platform === 'win32' ? { USERPROFILE: profile, APPDATA: path.join(profile, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(profile, 'AppData', 'Local') } : {}) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let failure: Error | null = null;
  const collect = (chunk: Buffer) => { output = `${output}${chunk}`.slice(-8_000); };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  child.on('error', (error) => { failure = error; });
  options.onSpawn?.(child);
  try {
    const deadline = Date.now() + (options.timeoutMs ?? LAUNCH_TIMEOUT_MS);
    let shownAt = 0;
    while (Date.now() < deadline) {
      if (failure) throw failure;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new MiniAppCheckError(`the app quit right after starting. ${output.slice(-OUTPUT_TAIL).trim()}`);
      }
      const shown = process.platform === 'win32' ? await windowsMiniAppHasWindow(child.pid!) : (await windowsOf(child.pid!)).some((box) => box.Width > 100 && box.Height > 100);
      if (shown) {
        shownAt ||= Date.now();
        if (Date.now() - shownAt >= TAURI_SETTLE_MS) return;
      } else {
        shownAt = 0;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new MiniAppCheckError(`no window opened. ${output.slice(-OUTPUT_TAIL).trim()}`);
  } finally {
    if (process.platform === 'win32') {
      await stopWindowsMiniApp(child);
      await removeWindowsMiniAppProfile(profile);
    } else {
      stop(child);
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

/** The frontend a Tauri app embeds is dist/: its entry and every relative script and stylesheet must be there. */
export function checkTauriFrontend(dist: string): void {
  const entry = path.join(dist, 'index.html');
  if (!fs.existsSync(entry)) throw new MiniAppCheckError(`${ENTRY} is missing. cortex:build must write it.`);
  const missing = miniAppPageAssets(fs.readFileSync(entry, 'utf8')).filter((asset) => {
    let decoded = asset;
    try { decoded = decodeURIComponent(asset); } catch { /* checked as written */ }
    return !fs.existsSync(path.join(dist, decoded));
  });
  if (missing.length) throw new MiniAppCheckError(`${ENTRY} loads files that are not in dist/: ${missing.slice(0, 5).join(', ')}. cortex:build must copy them into dist/.`);
}

/** The bundle identity and executable of a built Tauri app. */
function checkTauriBundle(app: { bundle: string; executable: string }): void {
  const info = path.join(app.bundle, 'Contents', 'Info.plist');
  if (!fs.existsSync(info) || !fs.existsSync(app.executable)) throw new MiniAppCheckError('the built Tauri app has no Info.plist or executable');
  if (!/<string>app\.cortex\.miniapp\.[a-z0-9-]+<\/string>/.test(fs.readFileSync(info, 'utf8'))) {
    throw new MiniAppCheckError('the built Tauri app does not carry the release identifier (app.cortex.miniapp.<id>)');
  }
}

/**
 * Looks into every built architecture, then starts the one this Mac can run: its
 * own, or the Intel build under Rosetta. Throws a MiniAppCheckError otherwise.
 */
export async function checkBuiltMiniApp(
  workspace: string,
  arches: readonly (keyof typeof APP_FOLDERS)[],
  options: { onSpawn?: (child: ChildProcess) => void; log: (line: string) => void; runtime?: MiniAppRuntime },
): Promise<void> {
  const runtime = options.runtime ?? 'electron';
  const apps = new Map(arches.map((arch) => [arch, builtApp(workspace, arch, runtime)]));
  if (runtime === 'tauri') {
    checkTauriFrontend(path.join(workspace, 'dist'));
    for (const app of apps.values()) checkTauriBundle(app);
  } else {
    for (const app of apps.values()) checkMiniAppArchive(app.archive);
  }
  options.log(`Package contents checked: ${arches.join(', ')}`);
  const runnable = process.arch === 'arm64' ? apps.get('arm64') ?? apps.get('x64') : apps.get('x64');
  if (!runnable) {
    options.log('The built app was not started: this Mac cannot run the chosen architecture.');
    return;
  }
  try {
    await (runtime === 'tauri' ? launchTauriMiniApp : launchMiniApp)(runnable.executable, options);
  } catch (error) {
    // EBADARCH: an Intel build on Apple Silicon without Rosetta.
    if ((error as NodeJS.ErrnoException).errno !== -86) throw error;
    options.log('The built app was not started: Rosetta is not installed.');
    return;
  }
  options.log(runtime === 'tauri' ? 'The built app started and its window stayed open.' : 'The built app started and its window shows content.');
}

/** Windows releases are checked locally before the publisher gets credentials. */
export async function checkBuiltWindowsMiniApp(workspace: string, productName: string, options: { onSpawn?: (child: ChildProcess) => void; log: (line: string) => void; runtime?: MiniAppRuntime }): Promise<void> {
  const runtime = options.runtime ?? 'electron';
  const app = windowsMiniAppExecutable(workspace, runtime, productName);
  if (runtime === 'tauri') checkTauriFrontend(path.join(workspace, 'dist'));
  else checkMiniAppArchive(app.archive);
  options.log('Windows x64 executable and package contents checked.');
  await (runtime === 'tauri' ? launchTauriMiniApp : launchMiniApp)(app.executable, options);
  options.log(runtime === 'tauri' ? 'The Windows app opened a window and stayed running.' : 'The Windows app opened and its window shows content.');
}

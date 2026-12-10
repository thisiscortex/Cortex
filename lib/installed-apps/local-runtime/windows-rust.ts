// Host-owned Windows Rust provisioning. No project/renderer path or command is accepted.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { CORTEX_DATA_DIR } from '../../paths';
import { TAURI_RECIPE } from './tauri';
import { ensurePrivateStateDirectory } from '../../private-state';

export interface WindowsRustStatus {
  phase: 'missing' | 'downloading' | 'installing' | 'ready' | 'error' | 'cancelled';
  version: string;
  downloadedBytes: number;
  totalBytes: number | null;
  lines: string[];
  error?: string;
}
interface Install {
  status: WindowsRustStatus;
  controller?: AbortController;
  promise?: Promise<void>;
  child?: ChildProcess;
}
declare global { var __cortexWindowsRust: Install | undefined; }

const VERSION = TAURI_RECIPE.rustToolchain;
const TRIPLE = 'x86_64-pc-windows-msvc';
const INIT_URL = `https://static.rust-lang.org/rustup/archive/1.28.2/${TRIPLE}/rustup-init.exe`;
const INIT_SHA256 = '88d8258dcf6ae4f7a80c7d1088e1f36fa7025a1cfd1343731b4ee6f385121fc0';
const MAX_DOWNLOAD = 32 * 1024 * 1024;
const root = () => path.join(CORTEX_DATA_DIR, 'toolchains', 'rust-windows-x64');
const cargoHome = () => path.join(root(), 'cargo');
const rustupHome = () => path.join(root(), 'rustup');
const bin = () => path.join(rustupHome(), 'toolchains', `${VERSION}-${TRIPLE}`, 'bin');
const rustup = () => path.join(cargoHome(), 'bin', 'rustup.exe');
const fresh = (): WindowsRustStatus => ({ phase: 'missing', version: VERSION, downloadedBytes: 0, totalBytes: null, lines: [] });
const state = (): Install => (globalThis.__cortexWindowsRust ||= { status: fresh() });

function publicRustLine(value: string): string {
  const line = value.replace(/\u001b\[[0-9;]*m/g, '').trim();
  // rustup's wrapped post-install PATH advice is irrelevant for private homes
  // and can disclose the owner path across several lines. Keep labelled setup
  // diagnostics only; progress/readiness is supplied by our own status fields.
  if (!/^(?:info|warn|error):/i.test(line)) return '';
  return line.replaceAll(CORTEX_DATA_DIR, '<cortex-data>')
    .replace(/[A-Za-z]:[\\/][^"'\r\n]*/g, '<path>')
    .replace(/\\\\[^\\\s]+\\[^"'\r\n]*/g, '<path>').slice(0, 400);
}

function requireWindows(): void {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Managed Rust setup requires Windows x64.');
}
function safeTree(file: string, create = false): void {
  const relative = path.relative(root(), file);
  if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) throw new Error('Rust setup path escaped its owner.');
  for (const ancestor of [CORTEX_DATA_DIR, path.dirname(root())]) {
    if (fs.lstatSync(ancestor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Rust setup cannot use a linked owner.');
  }
  if (create) ensurePrivateStateDirectory(root());
  let current = root();
  for (const segment of ['', ...relative.split(path.sep).filter(Boolean)]) {
    if (segment) current = path.join(current, segment);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error('Rust setup cannot use a linked path.');
  }
}
export function windowsRustEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.PATH = `${bin()}${path.delimiter}${path.join(cargoHome(), 'bin')}${path.delimiter}${process.env.PATH || ''}`;
  env.CARGO_HOME = cargoHome(); env.RUSTUP_HOME = rustupHome();
  env.RUSTUP_TOOLCHAIN = VERSION; env.RUSTUP_INIT_SKIP_PATH_CHECK = 'yes';
  env.RUSTUP_NO_UPDATE_CHECK = '1'; env.CARGO_TERM_COLOR = 'never';
  return env;
}
export function managedWindowsRust(): { cargo: string; rustc: string; rustup: string } | null {
  if (process.platform !== 'win32' || process.arch !== 'x64') return null;
  const tools = { cargo: path.join(bin(), 'cargo.exe'), rustc: path.join(bin(), 'rustc.exe'), rustup: rustup() };
  try {
    for (const file of Object.values(tools)) { safeTree(file); if (!fs.lstatSync(file).isFile()) return null; }
    const options = { encoding: 'utf8' as const, windowsHide: true, timeout: 10_000, env: windowsRustEnvironment(), stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'] };
    if (!execFileSync(tools.cargo, ['--version'], options).startsWith(`cargo ${VERSION} `)
      || !execFileSync(tools.rustc, ['--version'], options).startsWith(`rustc ${VERSION} `)) return null;
    return tools;
  } catch { return null; }
}
export function windowsRustStatus(): WindowsRustStatus {
  requireWindows();
  const install = state();
  if (!install.promise && managedWindowsRust()) install.status = { ...install.status, phase: 'ready', error: undefined };
  else if (!install.promise && install.status.phase === 'ready') install.status = fresh();
  return { ...install.status, lines: install.status.lines.map(publicRustLine).filter(Boolean) };
}
function killOwned(install: Install): void {
  const child = install.child;
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 15_000, stdio: 'ignore' });
  }
}
function run(install: Install, command: string, args: string[], signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: windowsRustEnvironment(), cwd: root(), windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    install.child = child;
    let output = 0;
    let failure: Error | undefined;
    const cancel = () => killOwned(install);
    signal.addEventListener('abort', cancel, { once: true });
    const append = (chunk: Buffer) => {
      output += chunk.length;
      if (output > 2 * 1024 * 1024) { failure = new Error('Rust setup output exceeded its bound.'); killOwned(install); return; }
      install.status.lines.push(...chunk.toString().split(/[\r\n]+/).map(publicRustLine).filter(Boolean));
      install.status.lines = install.status.lines.slice(-40);
    };
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.once('error', error => { failure = error; });
    child.once('close', code => { signal.removeEventListener('abort', cancel); install.child = undefined; if (signal.aborted) reject(new Error('Rust setup cancelled.')); else if (failure) reject(failure); else if (code !== 0) reject(new Error(`Rust setup exited with ${code}.`)); else resolve(); });
    if (signal.aborted) cancel();
  });
}
export async function ensureWindowsRust(): Promise<void> {
  requireWindows();
  const install = state();
  if (install.promise) return install.promise;
  if (managedWindowsRust()) return;
  install.status = { ...fresh(), phase: 'downloading' };
  const controller = new AbortController(); install.controller = controller;
  const timeout = setTimeout(() => controller.abort(), 15 * 60_000); timeout.unref();
  const shutdown = () => killOwned(install);
  process.once('exit', shutdown);
  install.promise = Promise.resolve().then(async () => {
    const installer = path.join(root(), 'rustup-init.exe');
    let fd: number | undefined;
    try {
      safeTree(root(), true);
      for (const file of [cargoHome(), rustupHome(), rustup()]) safeTree(file);
      controller.signal.throwIfAborted();
      safeTree(installer);
      // Fresh exclusive file: never execute a prior incomplete or substituted download.
      if (fs.existsSync(installer)) fs.unlinkSync(installer);
      const response = await fetch(INIT_URL, { redirect: 'error', signal: controller.signal });
      if (!response.ok || !response.body) throw new Error(`Rust download failed (${response.status}).`);
      const length = Number(response.headers.get('content-length'));
      if (length > MAX_DOWNLOAD) throw new Error('Rust installer exceeds its bound.');
      install.status.totalBytes = Number.isFinite(length) && length > 0 ? length : null;
      fd = fs.openSync(installer, 'wx');
      const hash = crypto.createHash('sha256');
      const reader = response.body.getReader();
      try {
        while (true) {
          const { value: chunk, done } = await reader.read();
          if (done) break;
          install.status.downloadedBytes += chunk.length;
          if (install.status.downloadedBytes > MAX_DOWNLOAD) throw new Error('Rust installer exceeds its bound.');
          fs.writeSync(fd, chunk); hash.update(chunk);
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      fs.closeSync(fd); fd = undefined;
      if (hash.digest('hex') !== INIT_SHA256) throw new Error('Rust installer checksum mismatch.');
      safeTree(installer);
      if (!fs.lstatSync(installer).isFile() || crypto.createHash('sha256').update(fs.readFileSync(installer)).digest('hex') !== INIT_SHA256) throw new Error('Rust installer changed before execution.');
      controller.signal.throwIfAborted(); install.status.phase = 'installing';
      await run(install, installer, ['-y', '--no-modify-path', '--profile', 'minimal', '--default-host', TRIPLE, '--default-toolchain', VERSION], controller.signal);
      if (!managedWindowsRust()) throw new Error('Rust setup did not produce the pinned Cargo/Rustc versions.');
      install.status.phase = 'ready';
    } catch (error) {
      install.status.phase = controller.signal.aborted ? 'cancelled' : 'error';
      install.status.error = (error instanceof Error ? error.message : 'Rust setup failed.').replaceAll(CORTEX_DATA_DIR, '<cortex-data>');
      throw error;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      try { fs.unlinkSync(installer); } catch { /* no installer retained after setup */ }
      clearTimeout(timeout); process.removeListener('exit', shutdown);
      install.controller = undefined; install.promise = undefined;
    }
  });
  return install.promise;
}
export function startWindowsRust(): WindowsRustStatus {
  void ensureWindowsRust().catch(() => {});
  return windowsRustStatus();
}
export function cancelWindowsRust(): WindowsRustStatus {
  state().controller?.abort(); return windowsRustStatus();
}

/** Native setup uses the same single install, with its existing progress/Cancel owner. */
export async function prepareWindowsRust(signal: AbortSignal, report: (line: string) => void): Promise<void> {
  signal.throwIfAborted();
  const stop = () => state().controller?.abort();
  signal.addEventListener('abort', stop, { once: true });
  let previous = '';
  const update = () => {
    const current = state().status;
    const line = current.phase === 'downloading' ? `Rust ${VERSION}: downloading ${Math.round(current.downloadedBytes / 1024)} KiB` : current.lines.at(-1) || `Rust ${VERSION}: ${current.phase}`;
    if (line !== previous) { previous = line; report(line); }
  };
  const timer = setInterval(update, 1_000); timer.unref();
  try { await ensureWindowsRust(); update(); }
  finally { clearInterval(timer); signal.removeEventListener('abort', stop); }
}

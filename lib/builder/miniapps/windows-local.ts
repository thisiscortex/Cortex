// Windows-only plumbing for the same trusted split release driver used on Mac.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolveUserPath } from '../process';
import { MINI_APP_OUTPUT_DIRS, type MiniAppRuntime } from './kit';
import { managedWindowsRust, windowsRustEnvironment } from '../../installed-apps/local-runtime/windows-rust';

/** Utility-process Node enables Electron ASAR virtualization too. Read external
 *  package bytes with the raw builtin; ordinary Node/Bun and Mac stay unchanged. */
export function miniAppArchiveFs(): typeof fs {
  return process.platform === 'win32' && process.versions.electron
    ? createRequire(process.execPath)('original-fs') as typeof fs : fs;
}

/** Deliberate allowlist: the project build never receives the host's tokens. */
export function windowsMiniAppEnv(runtime?: MiniAppRuntime): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {};
  const allowed = new Set(['systemroot', 'windir', 'comspec', 'pathext', 'temp', 'tmp', 'userprofile', 'appdata', 'localappdata', 'programfiles', 'programfiles(x86)', 'programdata', 'homedrive', 'homepath', 'home', 'username', 'lang', 'number_of_processors', 'processor_architecture', 'bun_install', 'bun_install_cache_dir', 'node_options']);
  for (const [key, value] of Object.entries(process.env)) if (allowed.has(key.toLowerCase())) env[key] = value;
  env.PATH = resolveUserPath();
  env.NODE_ENV = 'production';
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  env.GIT_TERMINAL_PROMPT = '0';
  if (runtime === 'tauri' && managedWindowsRust()) {
    const rust = windowsRustEnvironment();
    env.PATH = `${rust.PATH}${path.delimiter}${env.PATH}`;
    env.CARGO_HOME = rust.CARGO_HOME; env.RUSTUP_HOME = rust.RUSTUP_HOME; env.RUSTUP_TOOLCHAIN = rust.RUSTUP_TOOLCHAIN;
  }
  return env as NodeJS.ProcessEnv;
}

/** Only kill a still-live ChildProcess owned by this job, never a process name. */
export async function stopWindowsMiniApp(child: Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode'>): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 15_000 }, (error) => {
      if (!error || child.exitCode !== null || child.signalCode !== null) resolve();
      else reject(new Error('Could not stop the owned Windows app process tree.'));
    });
  });
}

/** Bun on Windows does not consistently honor fs.rm's built-in retry options. */
export async function removeWindowsMiniAppProfile(profile: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await fs.promises.rm(profile, { recursive: true, force: true }); return; }
    catch (error) {
      if (attempt >= 25 || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

/** Fixed recipe output, never an executable path supplied by the renderer. */
export function windowsMiniAppExecutable(workspace: string, runtime: MiniAppRuntime, productName: string): { executable: string; archive: string } {
  const output = path.join(workspace, MINI_APP_OUTPUT_DIRS[runtime]);
  const folder = runtime === 'tauri' ? path.join(output, 'cargo-target', 'release') : path.join(output, 'win-unpacked');
  const names = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.toLowerCase().endsWith('.exe') && !/^uninstall/i.test(name)) : [];
  const name = runtime === 'tauri' ? `${productName}.exe` : names.length === 1 ? names[0] : '';
  const executable = path.join(folder, name);
  if (!name || !fs.lstatSync(executable, { throwIfNoEntry: false })?.isFile()) throw new Error('The Windows recipe produced no unambiguous application executable.');
  const fd = fs.openSync(executable, 'r');
  try {
    const dos = Buffer.alloc(64);
    fs.readSync(fd, dos, 0, dos.length, 0);
    if (dos.toString('ascii', 0, 2) !== 'MZ') throw new Error('The Windows application is not a PE executable.');
    const pe = Buffer.alloc(6);
    fs.readSync(fd, pe, 0, pe.length, dos.readUInt32LE(60));
    if (pe.readUInt32LE(0) !== 0x4550 || pe.readUInt16LE(4) !== 0x8664) throw new Error('The Windows application is not x64.');
  } finally { fs.closeSync(fd); }
  return { executable, archive: path.join(folder, 'resources', 'app.asar') };
}

/** A visible HWND proves the Tauri process opened a window; content still needs UI QA. */
export async function windowsMiniAppHasWindow(pid: number): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p -and $p.MainWindowHandle -ne 0){'visible'}`], { windowsHide: true, timeout: 5_000 }, (error, stdout) => resolve(!error && stdout.trim() === 'visible'));
  });
}

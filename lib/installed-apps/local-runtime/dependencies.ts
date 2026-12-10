import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { InstalledAppError } from '../errors';
import { beginNativeStep } from './progress';
import type { LocalRuntimeDependencyStatus, NativeSourceManifest } from './types';
import { electronWorkspaceRevisionRoot, electronWorkspaceSourceRoot, readElectronWorkspaceStatus } from './workspace';
import { CORTEX_NATIVE_BUN_VERSION } from './package-contract';

const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const installs = new Map<string, Promise<LocalRuntimeDependencyStatus>>();

interface DependencyReceipt {
  version: 1;
  appId: string;
  runtime: 'electron';
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  sourceHash: string;
  lockHash: string;
  bunVersion: string;
  frozen: true;
  lifecycleScripts: false;
  installedAt: string;
  logTail: string[];
}

export interface DependencyCommandResult { code: number; stdout: string; stderr: string; }
export interface DependencyCommandOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** Aborting kills the command's process tree (the user pressed Cancel). */
  signal?: AbortSignal;
  /** Every chunk the command prints, for live progress. */
  onOutput?: (chunk: string) => void;
}

export type DependencyCommandRunner = (command: string, args: string[], options: DependencyCommandOptions) => Promise<DependencyCommandResult>;

function invalid(message: string, code = 'installed_app_dependency_prepare_failed', status = 409): never {
  throw new InstalledAppError(message, code, status);
}

function lockHash(source: NativeSourceManifest): string {
  const lock = source.files.find((file) => file.path === 'bun.lock');
  if (!lock) invalid('Frozen Bun lockfile is unavailable.', 'installed_app_native_preflight_blocked');
  return lock.sha256;
}

function safeDirectory(directory: string, create = false): void {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isDirectory() || stat.isSymbolicLink()) invalid('Managed dependency directory is unsafe.');
    return;
  }
  if (!create) invalid('Managed Electron workspace is unavailable.', 'installed_app_native_workspace_missing');
  fs.mkdirSync(directory, { mode: 0o700 });
}

function redact(text: string): string {
  return text
    .replaceAll(os.homedir(), '<home>')
    .replace(/((?:token|secret|password|api[_-]?key)[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .replace(/https?:\/\/[^\s/@:]+:[^\s/@]+@/gi, 'https://[redacted]@');
}

function logTail(stdout: string, stderr: string): string[] {
  return redact(`${stdout}\n${stderr}`).split(/\r?\n/).filter(Boolean).slice(-80).map((line) => line.slice(0, 2000));
}

function receipt(value: unknown, appId: string, source: NativeSourceManifest): DependencyReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.version !== 1 || input.appId !== appId || input.runtime !== 'electron'
    || input.adapterId !== 'cortex-electron-v1' || input.adapterVersion !== source.adapterVersion
    || input.sourceHash !== source.sourceHash || input.lockHash !== lockHash(source)
    || input.bunVersion !== CORTEX_NATIVE_BUN_VERSION
    || input.frozen !== true || input.lifecycleScripts !== false
    || typeof input.installedAt !== 'string' || !Number.isFinite(Date.parse(input.installedAt))
    || !Array.isArray(input.logTail) || input.logTail.some((line) => typeof line !== 'string' || line.length > 2000)) return null;
  return input as unknown as DependencyReceipt;
}

function writeReceipt(file: string, value: DependencyReceipt): void {
  const temporary = path.join(path.dirname(file), `.dependencies-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows. */ }
}

function statusFromReceipt(value: DependencyReceipt): LocalRuntimeDependencyStatus {
  return {
    ready: true, sourceHash: value.sourceHash, lockHash: value.lockHash,
    adapterId: value.adapterId, adapterVersion: value.adapterVersion,
    bunVersion: value.bunVersion, installedAt: value.installedAt, logTail: value.logTail,
  };
}

export function sanitizedElectronDependencyEnv(revisionRoot: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const runtimeHome = path.join(revisionRoot, 'runtime-home');
  const temporary = path.join(revisionRoot, 'tmp');
  const cache = path.join(revisionRoot, 'bun-cache');
  for (const directory of [runtimeHome, temporary, cache]) safeDirectory(directory, true);
  return {
    PATH: base.PATH || '',
    HOME: runtimeHome,
    TMPDIR: temporary,
    TEMP: temporary,
    TMP: temporary,
    CI: '1',
    NODE_ENV: 'production',
    NO_COLOR: '1',
    BUN_INSTALL_CACHE_DIR: cache,
    ...(process.platform === 'win32' ? {
      SystemRoot: base.SystemRoot || 'C:\\Windows',
      WINDIR: base.WINDIR || base.SystemRoot || 'C:\\Windows',
      ComSpec: base.ComSpec || 'C:\\Windows\\System32\\cmd.exe',
      PATHEXT: base.PATHEXT || '.COM;.EXE;.BAT;.CMD',
    } : {}),
  };
}

export const defaultDependencyCommandRunner: DependencyCommandRunner = (command, args, options) => new Promise((resolve, reject) => {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = ''; let stderr = ''; let bytes = 0; let settled = false;
  const finish = (error?: Error, result?: DependencyCommandResult) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
    if (error) reject(error); else resolve(result!);
  };
  const killTree = () => {
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
  };
  const onAbort = () => {
    killTree();
    finish(new InstalledAppError('Cancelled.', 'installed_app_native_step_cancelled', 409));
  };
  const append = (target: 'stdout' | 'stderr', chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > MAX_OUTPUT_BYTES) {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
      finish(new InstalledAppError('Dependency output exceeded 2 MiB.', 'installed_app_dependency_output_too_large', 413));
      return;
    }
    const text = chunk.toString('utf8');
    if (target === 'stdout') stdout += text; else stderr += text;
    options.onOutput?.(text);
  };
  child.stdout.on('data', (chunk) => append('stdout', chunk));
  child.stderr.on('data', (chunk) => append('stderr', chunk));
  child.once('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') { finish(error); return; }
    const tool = path.basename(command);
    finish(new InstalledAppError(`\u201c${tool}\u201d was not found. Install it and make sure it is on your PATH, then try again.`, 'installed_app_tool_unavailable', 409));
  });
  child.once('exit', (code) => finish(undefined, { code: code ?? -1, stdout, stderr }));
  const timer = setTimeout(() => {
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
    finish(new InstalledAppError('Frozen dependency install timed out.', 'installed_app_dependency_timeout', 504));
  }, options.timeoutMs);
  timer.unref?.();
  if (options.signal?.aborted) onAbort();
  else options.signal?.addEventListener('abort', onAbort, { once: true });
});

export function readElectronDependencyStatus(appId: string, source: NativeSourceManifest): LocalRuntimeDependencyStatus {
  const revisionRoot = electronWorkspaceRevisionRoot(appId, source.sourceHash);
  const receiptFile = path.join(revisionRoot, 'dependencies.json');
  const fileStat = fs.lstatSync(receiptFile, { throwIfNoEntry: false });
  if (!fileStat) return {
    ready: false, sourceHash: source.sourceHash, lockHash: lockHash(source),
    adapterId: 'cortex-electron-v1', adapterVersion: source.adapterVersion,
  };
  if (!fileStat.isFile() || fileStat.isSymbolicLink() || fileStat.size > 256 * 1024) invalid('Dependency receipt is unsafe.');
  let value: unknown;
  try { value = JSON.parse(fs.readFileSync(receiptFile, 'utf8')); } catch { invalid('Dependency receipt is invalid.'); }
  const checked = receipt(value, appId, source);
  if (!checked) invalid('Dependency receipt does not match the trusted source.');
  const modules = path.join(electronWorkspaceSourceRoot(appId, source.sourceHash), 'node_modules');
  safeDirectory(modules);
  return statusFromReceipt(checked);
}

/** Bun's Windows installer still hits legacy path limits. Keep the immutable
 * workspace and receipts in place; expose a short, private execution alias only
 * for the fixed, lifecycle-script-free dependency commands. */
export async function withDependencyWorkspacePath<T>(revisionRoot: string, action: (root: string) => Promise<T>): Promise<T> {
  if (process.platform !== 'win32') return action(revisionRoot);
  const capsule = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cortex-miniapp-deps-'));
  const alias = path.join(capsule, 'w');
  try {
    fs.symlinkSync(revisionRoot, alias, 'junction');
    if (fs.realpathSync.native(alias) !== fs.realpathSync.native(revisionRoot)) invalid('Dependency workspace alias is unsafe.');
    return await action(alias);
  } finally {
    const link = fs.lstatSync(alias, { throwIfNoEntry: false });
    if (link) {
      if (!link.isSymbolicLink()) invalid('Dependency workspace alias changed during installation.');
      fs.unlinkSync(alias); // Remove only the junction, never its managed target.
    }
    fs.rmdirSync(capsule);
  }
}

export async function installElectronDependencies(appId: string, source: NativeSourceManifest, runner: DependencyCommandRunner = defaultDependencyCommandRunner): Promise<LocalRuntimeDependencyStatus> {
  const key = `${appId}:${source.sourceHash}`;
  const existing = installs.get(key);
  if (existing) return existing;
  const progress = beginNativeStep(appId, 'dependencies', runner);
  runner = progress.runner;
  const job = (async () => {
    const preparation = readElectronWorkspaceStatus(appId, source);
    if (!preparation.prepared || !preparation.trusted || preparation.stale) invalid('Exact Electron source workspace is not trusted.', 'installed_app_native_trust_required');
    const ready = readElectronDependencyStatus(appId, source);
    if (ready.ready) return ready;
    const revisionRoot = electronWorkspaceRevisionRoot(appId, source.sourceHash);
    const sourceRoot = electronWorkspaceSourceRoot(appId, source.sourceHash);
    safeDirectory(revisionRoot);
    safeDirectory(sourceRoot);
    return withDependencyWorkspacePath(revisionRoot, async (executionRoot) => {
    const env = sanitizedElectronDependencyEnv(executionRoot);
    const cwd = path.join(executionRoot, 'source');
    const versionResult = await runner('bun', ['--version'], { cwd, env, timeoutMs: 30_000 });
    const bunVersion = versionResult.stdout.trim();
    if (versionResult.code !== 0 || bunVersion !== CORTEX_NATIVE_BUN_VERSION) {
      invalid(`Electron Mini Apps require Bun ${CORTEX_NATIVE_BUN_VERSION}; found ${bunVersion || 'unavailable'}.`, 'installed_app_bun_unavailable');
    }
    const result = await runner('bun', ['install', '--frozen-lockfile', '--ignore-scripts'], {
      cwd, env, timeoutMs: INSTALL_TIMEOUT_MS,
    });
    if (result.code !== 0) {
      const tail = logTail(result.stdout, result.stderr).slice(-12).join('\n');
      throw new InstalledAppError(`Frozen dependency install failed.${tail ? `\n${tail}` : ''}`, 'installed_app_dependency_install_failed', 409);
    }
    safeDirectory(path.join(sourceRoot, 'node_modules'));
    const value: DependencyReceipt = {
      version: 1, appId, runtime: 'electron', adapterId: 'cortex-electron-v1', adapterVersion: source.adapterVersion,
      sourceHash: source.sourceHash, lockHash: lockHash(source), bunVersion,
      frozen: true, lifecycleScripts: false, installedAt: new Date().toISOString(),
      logTail: logTail(result.stdout, result.stderr),
    };
    writeReceipt(path.join(revisionRoot, 'dependencies.json'), value);
    return statusFromReceipt(value);
    });
  })().finally(() => { installs.delete(key); progress.end(); });
  installs.set(key, job);
  return job;
}

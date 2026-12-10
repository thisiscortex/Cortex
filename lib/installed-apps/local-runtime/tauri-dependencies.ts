import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { InstalledAppError } from '../errors';
import type { LocalTauriDependencyStatus, NativeSourceManifest } from './types';
import type { DependencyCommandRunner } from './dependencies';
import { defaultDependencyCommandRunner, withDependencyWorkspacePath } from './dependencies';
import { beginNativeStep } from './progress';
import { readTauriWorkspaceStatus, tauriWorkspaceRevisionRoot, tauriWorkspaceSourceRoot } from './workspace';
import { TAURI_RECIPE } from './tauri';
import { CORTEX_NATIVE_BUN_VERSION } from './package-contract';
import { prepareWindowsRust, managedWindowsRust } from './windows-rust';

const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const jobs = new Map<string, Promise<LocalTauriDependencyStatus>>();

export interface TauriToolchain { cargo: string; rustc: string }

interface TauriDependencyReceipt {
  version: 1;
  appId: string;
  runtime: 'tauri';
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  sourceHash: string;
  lockHash: string;
  bunVersion: string;
  cargoVersion: string;
  rustcVersion: string;
  bunFrozen: true;
  cargoLocked: true;
  lifecycleScripts: false;
  installedAt: string;
  logTail: string[];
}

function invalid(message: string, code = 'installed_app_tauri_dependency_prepare_failed', status = 409): never {
  throw new InstalledAppError(message, code, status);
}

function safeDirectory(directory: string, create = false): void {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isDirectory() || stat.isSymbolicLink()) invalid('Managed Tauri dependency directory is unsafe.');
    return;
  }
  if (!create) invalid('Managed Tauri workspace is unavailable.', 'installed_app_native_workspace_missing');
  fs.mkdirSync(directory, { mode: 0o700 });
}

export function tauriLockHash(source: NativeSourceManifest): string {
  const cargo = source.files.find((file) => file.path === 'src-tauri/Cargo.lock') || source.files.find((file) => file.path === 'Cargo.lock');
  const bun = source.files.find((file) => file.path === 'bun.lock');
  if (!cargo || !bun) invalid('Frozen Cargo and Bun lockfiles are required.', 'installed_app_native_preflight_blocked');
  return crypto.createHash('sha256').update('cortex-tauri-lock-v1\0').update(cargo.sha256).update('\0').update(bun.sha256).digest('hex');
}

function redact(value: string): string {
  return value.replaceAll(os.homedir(), '<home>')
    .replace(/((?:token|secret|password|api[_-]?key)[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .replace(/https?:\/\/[^\s/@:]+:[^\s/@]+@/gi, 'https://[redacted]@');
}

function tail(...values: string[]): string[] {
  return redact(values.join('\n')).split(/\r?\n/).filter(Boolean).slice(-80).map((line) => line.slice(0, 2000));
}

export function sanitizedTauriDependencyEnv(revisionRoot: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const runtimeHome = path.join(revisionRoot, 'runtime-home');
  const temporary = path.join(revisionRoot, 'tmp');
  const bunCache = path.join(revisionRoot, 'bun-cache');
  const cargoHome = path.join(revisionRoot, 'cargo-home');
  const cargoTarget = path.join(revisionRoot, 'cargo-target');
  for (const directory of [runtimeHome, temporary, bunCache, cargoHome, cargoTarget]) safeDirectory(directory, true);
  return {
    PATH: base.PATH || '', HOME: runtimeHome, TMPDIR: temporary, TEMP: temporary, TMP: temporary,
    CI: '1', NODE_ENV: 'production', NO_COLOR: '1', BUN_INSTALL_CACHE_DIR: bunCache,
    CARGO_HOME: cargoHome, CARGO_TARGET_DIR: cargoTarget,
    CARGO_NET_GIT_FETCH_WITH_CLI: 'false', CARGO_TERM_COLOR: 'never', RUST_BACKTRACE: '0',
    ...(process.platform === 'win32' ? {
      SystemRoot: base.SystemRoot || 'C:\\Windows', WINDIR: base.WINDIR || base.SystemRoot || 'C:\\Windows',
      ComSpec: base.ComSpec || 'C:\\Windows\\System32\\cmd.exe', PATHEXT: base.PATHEXT || '.COM;.EXE;.BAT;.CMD',
    } : {}),
  };
}

function safeTool(file: string, label: string): string {
  if (!path.isAbsolute(file)) invalid(`${label} toolchain path is invalid.`, 'installed_app_tauri_toolchain_mismatch');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink()) invalid(`${label} toolchain is unavailable.`, 'installed_app_tauri_toolchain_mismatch');
  return file;
}

export function resolveTauriToolchain(base: NodeJS.ProcessEnv = process.env): TauriToolchain {
  if (process.platform === 'win32') {
    const managed = managedWindowsRust();
    if (managed) return { cargo: managed.cargo, rustc: managed.rustc };
  }
  try {
    const options = { encoding: 'utf8' as const, env: base, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'] };
    const cargo = execFileSync('rustup', ['which', '--toolchain', TAURI_RECIPE.rustToolchain, 'cargo'], options).trim();
    const rustc = execFileSync('rustup', ['which', '--toolchain', TAURI_RECIPE.rustToolchain, 'rustc'], options).trim();
    return { cargo: safeTool(cargo, 'Cargo'), rustc: safeTool(rustc, 'Rustc') };
  } catch {
    invalid('Pinned Rust toolchain could not be resolved before isolation.', 'installed_app_tauri_toolchain_mismatch');
  }
}

function parseReceipt(value: unknown, appId: string, source: NativeSourceManifest): TauriDependencyReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.version !== 1 || input.appId !== appId || input.runtime !== 'tauri'
    || input.adapterId !== TAURI_RECIPE.id || input.adapterVersion !== source.adapterVersion
    || input.sourceHash !== source.sourceHash || input.lockHash !== tauriLockHash(source)
    || input.bunVersion !== CORTEX_NATIVE_BUN_VERSION
    || input.cargoVersion !== TAURI_RECIPE.rustToolchain || input.rustcVersion !== TAURI_RECIPE.rustToolchain
    || input.bunFrozen !== true || input.cargoLocked !== true || input.lifecycleScripts !== false
    || typeof input.installedAt !== 'string' || !Number.isFinite(Date.parse(input.installedAt))
    || !Array.isArray(input.logTail) || input.logTail.some((line) => typeof line !== 'string' || line.length > 2000)) return null;
  return input as unknown as TauriDependencyReceipt;
}

function publicStatus(value: TauriDependencyReceipt): LocalTauriDependencyStatus {
  return {
    ready: true, sourceHash: value.sourceHash, lockHash: value.lockHash,
    adapterId: value.adapterId, adapterVersion: value.adapterVersion,
    bunVersion: value.bunVersion, cargoVersion: value.cargoVersion, rustcVersion: value.rustcVersion,
    installedAt: value.installedAt, logTail: value.logTail,
  };
}

function writeReceipt(file: string, value: TauriDependencyReceipt): void {
  const temporary = path.join(path.dirname(file), `.tauri-dependencies-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows */ }
}

export function readTauriDependencyStatus(appId: string, source: NativeSourceManifest): LocalTauriDependencyStatus {
  const revisionRoot = tauriWorkspaceRevisionRoot(appId, source.sourceHash);
  const file = path.join(revisionRoot, 'tauri-dependencies.json');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return {
    ready: false, sourceHash: source.sourceHash, lockHash: tauriLockHash(source),
    adapterId: TAURI_RECIPE.id, adapterVersion: source.adapterVersion,
  };
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) invalid('Tauri dependency receipt is unsafe.');
  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { invalid('Tauri dependency receipt is invalid.'); }
  const receipt = parseReceipt(raw, appId, source);
  if (!receipt) invalid('Tauri dependency receipt does not match the trusted source.');
  safeDirectory(path.join(tauriWorkspaceSourceRoot(appId, source.sourceHash), 'node_modules'));
  safeDirectory(path.join(revisionRoot, 'cargo-home'));
  return publicStatus(receipt);
}

export async function installTauriDependencies(
  appId: string,
  source: NativeSourceManifest,
  runner: DependencyCommandRunner = defaultDependencyCommandRunner,
  toolchain: TauriToolchain | undefined = process.platform === 'win32' ? undefined : resolveTauriToolchain(),
): Promise<LocalTauriDependencyStatus> {
  const key = `${appId}:${source.sourceHash}:tauri`;
  const active = jobs.get(key);
  if (active) return active;
  const progress = beginNativeStep(appId, 'dependencies', runner);
  runner = progress.runner;
  const job = (async () => {
    const preparation = readTauriWorkspaceStatus(appId, source);
    if (!preparation.prepared || !preparation.trusted || preparation.stale) invalid('Exact Tauri source workspace is not trusted.', 'installed_app_native_trust_required');
    const existing = readTauriDependencyStatus(appId, source);
    if (existing.ready) return existing;
    const revisionRoot = tauriWorkspaceRevisionRoot(appId, source.sourceHash);
    const sourceRoot = tauriWorkspaceSourceRoot(appId, source.sourceHash);
    safeDirectory(revisionRoot); safeDirectory(sourceRoot);
    if (!toolchain && process.platform === 'win32') await prepareWindowsRust(progress.signal, progress.report);
    const resolvedToolchain = toolchain ?? resolveTauriToolchain();
    return withDependencyWorkspacePath(revisionRoot, async (executionRoot) => {
    const env = sanitizedTauriDependencyEnv(executionRoot);
    const cwd = path.join(executionRoot, 'source');
    env.RUSTC = resolvedToolchain.rustc;
    const [bunProbe, cargoProbe, rustcProbe] = await Promise.all([
      runner('bun', ['--version'], { cwd, env, timeoutMs: 30_000 }),
      runner(resolvedToolchain.cargo, ['--version'], { cwd, env, timeoutMs: 30_000 }),
      runner(resolvedToolchain.rustc, ['--version'], { cwd, env, timeoutMs: 30_000 }),
    ]);
    const bunVersion = bunProbe.stdout.trim();
    const cargoVersion = /^cargo (\d+\.\d+\.\d+)/.exec(cargoProbe.stdout.trim())?.[1] || '';
    const rustcVersion = /^rustc (\d+\.\d+\.\d+)/.exec(rustcProbe.stdout.trim())?.[1] || '';
    if (bunProbe.code !== 0 || bunVersion !== CORTEX_NATIVE_BUN_VERSION) {
      invalid(`Tauri Mini Apps require Bun ${CORTEX_NATIVE_BUN_VERSION}; found ${bunVersion || 'unavailable'}.`, 'installed_app_bun_unavailable');
    }
    if (cargoProbe.code !== 0 || rustcProbe.code !== 0 || cargoVersion !== TAURI_RECIPE.rustToolchain || rustcVersion !== TAURI_RECIPE.rustToolchain) {
      invalid(`Tauri requires cargo/rustc ${TAURI_RECIPE.rustToolchain}.`, 'installed_app_tauri_toolchain_mismatch');
    }
    const bunInstall = await runner('bun', ['install', '--frozen-lockfile', '--ignore-scripts'], { cwd, env, timeoutMs: INSTALL_TIMEOUT_MS });
    if (bunInstall.code !== 0) throw new InstalledAppError(`Frozen Tauri frontend install failed.\n${tail(bunInstall.stdout, bunInstall.stderr).slice(-12).join('\n')}`, 'installed_app_dependency_install_failed', 409);
    safeDirectory(path.join(sourceRoot, 'node_modules'));
    const cargoFetch = await runner(resolvedToolchain.cargo, ['fetch', '--locked', '--manifest-path', 'src-tauri/Cargo.toml'], { cwd, env, timeoutMs: INSTALL_TIMEOUT_MS });
    if (cargoFetch.code !== 0) throw new InstalledAppError(`Frozen Cargo fetch failed.\n${tail(cargoFetch.stdout, cargoFetch.stderr).slice(-12).join('\n')}`, 'installed_app_dependency_install_failed', 409);
    const receipt: TauriDependencyReceipt = {
      version: 1, appId, runtime: 'tauri', adapterId: TAURI_RECIPE.id, adapterVersion: source.adapterVersion,
      sourceHash: source.sourceHash, lockHash: tauriLockHash(source), bunVersion, cargoVersion, rustcVersion,
      bunFrozen: true, cargoLocked: true, lifecycleScripts: false, installedAt: new Date().toISOString(),
      logTail: tail(bunInstall.stdout, bunInstall.stderr, cargoFetch.stdout, cargoFetch.stderr),
    };
    writeReceipt(path.join(revisionRoot, 'tauri-dependencies.json'), receipt);
    return publicStatus(receipt);
    });
  })().finally(() => { jobs.delete(key); progress.end(); });
  jobs.set(key, job);
  return job;
}

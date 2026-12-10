import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { InstalledAppError } from '../errors';
import { defaultDependencyCommandRunner, readElectronDependencyStatus, sanitizedElectronDependencyEnv, withDependencyWorkspacePath, type DependencyCommandRunner } from './dependencies';
import { CORTEX_NATIVE_PACKAGE_MANAGER, CORTEX_NATIVE_RUN_SCRIPT, resolveCortexBunExecutable } from './package-contract';
import type { LocalElectronAdapterRuntimeStatus, LocalElectronLaunchPlan, NativeSourceManifest } from './types';
import { electronWorkspaceRevisionRoot, electronWorkspaceSourceRoot } from './workspace';

const ELECTRON_RUNTIME_TIMEOUT_MS = 10 * 60 * 1000;
const HASH = /^[a-f0-9]{64}$/;

interface AdapterRuntimeReceipt {
  version: 1;
  appId: string;
  runtime: 'electron';
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  sourceHash: string;
  lockHash: string;
  electronVersion: string;
  platform: NodeJS.Platform;
  architecture: string;
  binaryRelative: string;
  binaryHash: string;
  binarySize: number;
  preparedAt: string;
}

interface DevConsentReceipt extends AdapterRuntimeReceipt { consentedAt: string; }

function invalid(message: string, code = 'installed_app_electron_runtime_invalid', status = 409): never {
  throw new InstalledAppError(message, code, status);
}

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function safeDirectory(directory: string, create = false): void {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isDirectory() || stat.isSymbolicLink()) invalid('Managed Electron runtime directory is unsafe.');
    return;
  }
  if (!create) invalid('Managed Electron runtime directory is unavailable.');
  fs.mkdirSync(directory, { mode: 0o700 });
}

function safeFile(file: string, maximum = 256 * 1024 * 1024): fs.Stats {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maximum) invalid('Managed Electron runtime file is unsafe.');
  return stat;
}

function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function lockHash(source: NativeSourceManifest): string {
  const lock = source.files.find((file) => file.path === 'bun.lock');
  if (!lock) invalid('Electron lockfile is unavailable.');
  return lock.sha256;
}

function electronVersion(source: NativeSourceManifest): string {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const values = source.packageJson?.[field];
    if (values && typeof values === 'object' && !Array.isArray(values)) {
      const value = (values as Record<string, unknown>).electron;
      if (typeof value === 'string' && /^45\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value)) return value;
    }
  }
  invalid('Exact Electron 45 package is unavailable.');
}

function readJson(file: string): unknown {
  safeFile(file, 256 * 1024);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { invalid('Managed Electron runtime receipt is invalid.'); }
}

function writeJsonAtomic(file: string, value: object): void {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows. */ }
}

function receipt(value: unknown, appId: string, source: NativeSourceManifest): AdapterRuntimeReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const version = electronVersion(source);
  if (input.version !== 1 || input.appId !== appId || input.runtime !== 'electron'
    || input.adapterId !== 'cortex-electron-v1' || input.adapterVersion !== source.adapterVersion
    || input.sourceHash !== source.sourceHash || input.lockHash !== lockHash(source)
    || input.electronVersion !== version || input.platform !== process.platform || input.architecture !== process.arch
    || typeof input.binaryRelative !== 'string' || !input.binaryRelative || input.binaryRelative.includes('\\')
    || path.posix.isAbsolute(input.binaryRelative) || path.posix.normalize(input.binaryRelative) !== input.binaryRelative
    || typeof input.binaryHash !== 'string' || !HASH.test(input.binaryHash)
    || !Number.isSafeInteger(input.binarySize) || Number(input.binarySize) < 1
    || typeof input.preparedAt !== 'string' || !Number.isFinite(Date.parse(input.preparedAt))) return null;
  return input as unknown as AdapterRuntimeReceipt;
}

function binaryForReceipt(appId: string, source: NativeSourceManifest, value: AdapterRuntimeReceipt, verifyHash: boolean): string {
  const sourceRoot = electronWorkspaceSourceRoot(appId, source.sourceHash);
  const binary = path.join(sourceRoot, ...value.binaryRelative.split('/'));
  if (!inside(binary, sourceRoot)) invalid('Electron runtime binary escaped the managed workspace.');
  const stat = safeFile(binary);
  if (stat.size !== value.binarySize || (verifyHash && sha256File(binary) !== value.binaryHash)) invalid('Electron runtime binary does not match its receipt.');
  return binary;
}

function publicStatus(value: AdapterRuntimeReceipt, consented?: DevConsentReceipt | null): LocalElectronAdapterRuntimeStatus {
  return {
    ready: true, consented: !!consented, sourceHash: value.sourceHash, lockHash: value.lockHash,
    adapterId: value.adapterId, adapterVersion: value.adapterVersion,
    electronVersion: value.electronVersion, platform: value.platform, architecture: value.architecture,
    binaryHash: value.binaryHash, preparedAt: value.preparedAt,
    ...(consented ? { consentedAt: consented.consentedAt } : {}),
  };
}

function files(appId: string, source: NativeSourceManifest) {
  const revisionRoot = electronWorkspaceRevisionRoot(appId, source.sourceHash);
  return {
    revisionRoot,
    runtimeReceipt: path.join(revisionRoot, 'electron-runtime.json'),
    consentReceipt: path.join(revisionRoot, 'dev-consent.json'),
  };
}

function readRuntimeReceipt(appId: string, source: NativeSourceManifest, verifyHash = false): AdapterRuntimeReceipt | null {
  const { runtimeReceipt } = files(appId, source);
  if (!fs.existsSync(runtimeReceipt)) return null;
  const value = receipt(readJson(runtimeReceipt), appId, source);
  if (!value) invalid('Electron runtime receipt does not match the trusted source.');
  binaryForReceipt(appId, source, value, verifyHash);
  return value;
}

function readConsent(appId: string, source: NativeSourceManifest, runtime: AdapterRuntimeReceipt): DevConsentReceipt | null {
  const { consentReceipt } = files(appId, source);
  if (!fs.existsSync(consentReceipt)) return null;
  const value = receipt(readJson(consentReceipt), appId, source);
  const input = value as DevConsentReceipt | null;
  if (!input || input.binaryHash !== runtime.binaryHash || typeof input.consentedAt !== 'string' || !Number.isFinite(Date.parse(input.consentedAt))) {
    invalid('Electron native-run consent does not match the runtime.');
  }
  return input;
}

export function readElectronAdapterRuntimeStatus(appId: string, source: NativeSourceManifest): LocalElectronAdapterRuntimeStatus {
  const dependency = readElectronDependencyStatus(appId, source);
  const runtime = readRuntimeReceipt(appId, source);
  if (runtime) return publicStatus(runtime, readConsent(appId, source, runtime));
  return {
    ready: false, consented: false, sourceHash: source.sourceHash, lockHash: dependency.lockHash,
    adapterId: 'cortex-electron-v1', adapterVersion: source.adapterVersion,
    electronVersion: electronVersion(source), platform: process.platform, architecture: process.arch,
  };
}

export async function prepareElectronAdapterRuntime(
  appId: string,
  source: NativeSourceManifest,
  runner: DependencyCommandRunner = defaultDependencyCommandRunner,
): Promise<LocalElectronAdapterRuntimeStatus> {
  const existing = readRuntimeReceipt(appId, source, true);
  if (existing) return publicStatus(existing, readConsent(appId, source, existing));
  const dependency = readElectronDependencyStatus(appId, source);
  if (!dependency.ready) invalid('Frozen Electron dependencies are not ready.', 'installed_app_dependency_prepare_required');
  const { revisionRoot, runtimeReceipt } = files(appId, source);
  const sourceRoot = electronWorkspaceSourceRoot(appId, source.sourceHash);
  const packageRoot = path.join(sourceRoot, 'node_modules', 'electron');
  safeDirectory(packageRoot);
  const packageJsonFile = path.join(packageRoot, 'package.json');
  const installScript = path.join(packageRoot, 'install.js');
  const checksums = path.join(packageRoot, 'checksums.json');
  const packageJson = readJson(packageJsonFile) as Record<string, unknown>;
  if (packageJson.version !== electronVersion(source)) invalid('Installed Electron package does not match the source recipe.');
  safeFile(installScript, 1024 * 1024);
  safeFile(checksums, 10 * 1024 * 1024);
  const dist = path.join(packageRoot, 'dist');
  const pathFile = path.join(packageRoot, 'path.txt');
  for (const target of [dist, pathFile]) {
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() || (target === dist && stat && !stat.isDirectory()) || (target === pathFile && stat && !stat.isFile())) invalid('Electron runtime staging path is unsafe.');
    if (stat) fs.rmSync(target, { recursive: stat.isDirectory(), force: true });
  }
  const cache = path.join(revisionRoot, 'electron-cache');
  safeDirectory(cache, true);
  // In packaged Cortex this server runs inside the Electron helper, which only
  // acts as Node with ELECTRON_RUN_AS_NODE; plain Node ignores the variable.
  const result = await withDependencyWorkspacePath(revisionRoot, async (executionRoot) => {
    const executionPackage = path.join(executionRoot, 'source', 'node_modules', 'electron');
    const env = { ...sanitizedElectronDependencyEnv(executionRoot), electron_config_cache: path.join(executionRoot, 'electron-cache'), ELECTRON_RUN_AS_NODE: '1' };
    return runner(process.execPath, [path.join(executionPackage, 'install.js')], { cwd: executionPackage, env, timeoutMs: ELECTRON_RUNTIME_TIMEOUT_MS });
  });
  if (result.code !== 0) {
    const tail = `${result.stdout}\n${result.stderr}`.replaceAll(os.homedir(), '<home>').split(/\r?\n/).filter(Boolean).slice(-12).join('\n');
    throw new InstalledAppError(`Official Electron runtime preparation failed.${tail ? `\n${tail}` : ''}`, 'installed_app_electron_runtime_prepare_failed', 409);
  }
  safeFile(pathFile, 1024);
  const platformPath = fs.readFileSync(pathFile, 'utf8').trim();
  if (!platformPath || platformPath.includes('\\') || path.posix.isAbsolute(platformPath) || path.posix.normalize(platformPath) !== platformPath || platformPath.startsWith('../')) {
    invalid('Electron runtime executable path is invalid.');
  }
  const binary = path.join(dist, ...platformPath.split('/'));
  if (!inside(binary, dist)) invalid('Electron runtime executable escaped its distribution root.');
  const binaryStat = safeFile(binary);
  const versionFile = path.join(dist, 'version');
  safeFile(versionFile, 128);
  if (fs.readFileSync(versionFile, 'utf8').trim().replace(/^v/, '') !== electronVersion(source)) invalid('Electron runtime version readback failed.');
  const value: AdapterRuntimeReceipt = {
    version: 1, appId, runtime: 'electron', adapterId: 'cortex-electron-v1', adapterVersion: source.adapterVersion,
    sourceHash: source.sourceHash, lockHash: dependency.lockHash, electronVersion: electronVersion(source),
    platform: process.platform, architecture: process.arch,
    binaryRelative: path.relative(sourceRoot, binary).split(path.sep).join('/'),
    binaryHash: sha256File(binary), binarySize: binaryStat.size, preparedAt: new Date().toISOString(),
  };
  writeJsonAtomic(runtimeReceipt, value);
  return publicStatus(value);
}

export function acceptElectronDevRun(appId: string, source: NativeSourceManifest): LocalElectronAdapterRuntimeStatus {
  const runtime = readRuntimeReceipt(appId, source, true);
  if (!runtime) invalid('Verified Electron runtime is unavailable.');
  const consent: DevConsentReceipt = { ...runtime, consentedAt: new Date().toISOString() };
  writeJsonAtomic(files(appId, source).consentReceipt, consent);
  return publicStatus(runtime, consent);
}

export function electronDevLaunchPlan(appId: string, source: NativeSourceManifest): LocalElectronLaunchPlan {
  const runtime = readRuntimeReceipt(appId, source, true);
  if (!runtime || !readConsent(appId, source, runtime)) invalid('Exact Electron native-run consent is required.', 'installed_app_native_run_consent_required');
  const revisionRoot = electronWorkspaceRevisionRoot(appId, source.sourceHash);
  const sourceRoot = electronWorkspaceSourceRoot(appId, source.sourceHash);
  const profile = path.join(revisionRoot, 'dev-profile');
  safeDirectory(profile, true);
  binaryForReceipt(appId, source, runtime, true);
  const executable = resolveCortexBunExecutable();
  const env: NodeJS.ProcessEnv = { ...sanitizedElectronDependencyEnv(revisionRoot), NODE_ENV: 'development', ELECTRON_ENABLE_LOGGING: '1' };
  return {
    runtime: 'electron',
    packageManager: CORTEX_NATIVE_PACKAGE_MANAGER,
    script: CORTEX_NATIVE_RUN_SCRIPT,
    executable, args: ['run', CORTEX_NATIVE_RUN_SCRIPT, '--', `--user-data-dir=${profile}`], cwd: sourceRoot,
    logFile: path.join(revisionRoot, 'native-debug.log'), env,
    sourceHash: source.sourceHash, lockHash: runtime.lockHash, binaryHash: runtime.binaryHash,
  };
}

export function electronLocalArtifactRuntime(appId: string, source: NativeSourceManifest): {
  executable: string;
  runtimeBundle: string;
  binaryHash: string;
  lockHash: string;
} {
  if (process.platform !== 'darwin' && !(process.platform === 'win32' && process.arch === 'x64')) invalid('Local Electron app artifacts require macOS or Windows x64.', 'installed_app_local_artifact_platform_unsupported');
  const runtime = readRuntimeReceipt(appId, source, true);
  if (!runtime) invalid('Verified Electron runtime is unavailable.', 'installed_app_electron_runtime_prepare_required');
  const executable = binaryForReceipt(appId, source, runtime, true);
  if (process.platform === 'win32') {
    const runtimeBundle = path.join(electronWorkspaceSourceRoot(appId, source.sourceHash), 'node_modules', 'electron', 'dist');
    if (executable !== path.join(runtimeBundle, 'electron.exe')) invalid('Electron Windows runtime executable is invalid.');
    safeDirectory(runtimeBundle);
    return { executable, runtimeBundle, binaryHash: runtime.binaryHash, lockHash: runtime.lockHash };
  }
  const marker = `${path.sep}Contents${path.sep}MacOS${path.sep}`;
  const index = executable.lastIndexOf(marker);
  if (index < 1) invalid('Electron runtime bundle could not be resolved.', 'installed_app_electron_runtime_invalid');
  const runtimeBundle = executable.slice(0, index);
  if (!runtimeBundle.endsWith('.app')) invalid('Electron runtime bundle is invalid.', 'installed_app_electron_runtime_invalid');
  safeDirectory(runtimeBundle);
  return { executable, runtimeBundle, binaryHash: runtime.binaryHash, lockHash: runtime.lockHash };
}

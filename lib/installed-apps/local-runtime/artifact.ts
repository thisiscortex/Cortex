import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import type { InstalledAppRecord, InstalledAppRuntimeRecord } from '../types';
import { installedAppNativeInstallReceiptFile } from '../paths';
import { InstalledAppError } from '../errors';
import { appIdentityHash, type AppIdentity } from './artifact-identity';
import { electronLocalArtifactRuntime, prepareElectronAdapterRuntime } from './adapter-runtime';
import { sanitizedElectronDependencyEnv } from './dependencies';
import { CORTEX_NATIVE_BUILD_SCRIPT, CORTEX_NATIVE_PACKAGE_MANAGER, resolveCortexBunExecutable } from './package-contract';
import { readElectronDependencyStatus } from './dependencies';
import type { LocalElectronArtifactBuildPlan, LocalElectronArtifactStatus, LocalElectronInstallPlan, NativeSourceManifest } from './types';
import { electronWorkspaceRevisionRoot, electronWorkspaceSourceRoot } from './workspace';

const HASH = /^[a-f0-9]{64}$/;

interface LocalArtifactReceipt {
  version: 1;
  appId: string;
  runtime: 'electron';
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  sourceHash: string;
  /** Absent on bundles built before name and icon were tracked. */
  identityHash?: string;
  lockHash: string;
  binaryHash: string;
  platform: 'darwin' | 'win32';
  architecture: string;
  bundleId: string;
  productName: string;
  artifactRelative: string;
  executableRelative: string;
  artifactHash: string;
  mainBinaryHash: string;
  fileCount: number;
  totalBytes: number;
  signature: 'adhoc' | 'unsigned';
  builtAt: string;
}

interface NativeInstallReceipt {
  version: 1;
  receiptVersion: 1;
  appId: string;
  runtime: 'electron';
  adapterId: 'cortex-electron-v1';
  adapterVersion: string;
  sourceHash: string;
  lockHash: string;
  binaryHash: string;
  artifactHash: string;
  bundleId: string;
  productName: string;
  architecture: string;
  installedBundleName: string;
  executableRelative: string;
  installedAt: string;
  validatedAt: string;
}

function invalid(message: string, code = 'installed_app_local_artifact_invalid', status = 409): never {
  throw new InstalledAppError(message, code, status);
}

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function safeFile(file: string, maximum = 1024 * 1024): fs.Stats {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maximum) invalid('Local Electron artifact state is unsafe.');
  return stat;
}

function readJson(file: string): unknown {
  safeFile(file);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { invalid('Local Electron artifact receipt is invalid.'); }
}

function writeJsonAtomic(file: string, value: object): void {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows. */ }
}

function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function pathsFor(appId: string, sourceHash: string) {
  const revisionRoot = electronWorkspaceRevisionRoot(appId, sourceHash);
  return {
    revisionRoot,
    sourceRoot: electronWorkspaceSourceRoot(appId, sourceHash),
    artifactRoot: path.join(revisionRoot, 'local-artifact'),
    receiptFile: path.join(revisionRoot, 'local-artifact.json'),
    consentFile: path.join(revisionRoot, 'local-build-consent.json'),
  };
}

function bundleId(appId: string): string {
  return `${ACTIVE_PRODUCT_PROFILE.appId}.miniapp.${appId}`;
}

function storageOwnerName(): string {
  return process.env.CORTEX_ELECTRON_DEV_INSTANCE === '1'
    ? `${ACTIVE_PRODUCT_PROFILE.electronUserDataName} Development`
    : ACTIVE_PRODUCT_PROFILE.electronUserDataName;
}

function parseReceipt(value: unknown, appId: string, source: NativeSourceManifest): LocalArtifactReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.version !== 1 || input.appId !== appId || input.runtime !== 'electron'
    || input.adapterId !== 'cortex-electron-v1' || input.adapterVersion !== source.adapterVersion
    || input.sourceHash !== source.sourceHash || input.lockHash !== readElectronDependencyStatus(appId, source).lockHash
    || typeof input.binaryHash !== 'string' || !HASH.test(input.binaryHash)
    || input.platform !== process.platform || !['darwin', 'win32'].includes(String(input.platform)) || input.architecture !== process.arch
    || input.bundleId !== bundleId(appId) || typeof input.productName !== 'string' || !input.productName
    || typeof input.artifactRelative !== 'string' || path.posix.isAbsolute(input.artifactRelative) || path.posix.normalize(input.artifactRelative) !== input.artifactRelative
    || typeof input.executableRelative !== 'string' || path.posix.isAbsolute(input.executableRelative) || path.posix.normalize(input.executableRelative) !== input.executableRelative
    || typeof input.artifactHash !== 'string' || !HASH.test(input.artifactHash)
    || typeof input.mainBinaryHash !== 'string' || !HASH.test(input.mainBinaryHash)
    || !Number.isSafeInteger(input.fileCount) || Number(input.fileCount) < 1
    || !Number.isSafeInteger(input.totalBytes) || Number(input.totalBytes) < 1
    || input.signature !== (process.platform === 'win32' ? 'unsigned' : 'adhoc') || typeof input.builtAt !== 'string' || !Number.isFinite(Date.parse(input.builtAt))) return null;
  return input as unknown as LocalArtifactReceipt;
}

function publicStatus(appId: string, source: NativeSourceManifest, receipt?: LocalArtifactReceipt | null): LocalElectronArtifactStatus {
  const dependency = readElectronDependencyStatus(appId, source);
  return {
    ready: !!receipt,
    sourceHash: source.sourceHash,
    lockHash: dependency.lockHash,
    adapterId: 'cortex-electron-v1',
    adapterVersion: source.adapterVersion,
    platform: process.platform,
    architecture: process.arch,
    ...(receipt ? {
      bundleId: receipt.bundleId,
      productName: receipt.productName,
      artifactHash: receipt.artifactHash,
      fileCount: receipt.fileCount,
      totalBytes: receipt.totalBytes,
      signature: receipt.signature,
      builtAt: receipt.builtAt,
    } : {}),
  };
}

function artifactReceipt(appId: string, source: NativeSourceManifest): { receipt: LocalArtifactReceipt; artifact: string; executable: string } {
  const { revisionRoot, receiptFile } = pathsFor(appId, source.sourceHash);
  if (!fs.existsSync(receiptFile)) invalid('Verified local Electron artifact is unavailable.', 'installed_app_local_artifact_required');
  const receipt = parseReceipt(readJson(receiptFile), appId, source);
  if (!receipt) invalid('Local Electron artifact receipt does not match the trusted source.');
  const artifact = path.join(revisionRoot, ...receipt.artifactRelative.split('/'));
  const executable = path.join(artifact, ...receipt.executableRelative.split('/'));
  if (!inside(artifact, revisionRoot) || !inside(executable, artifact)) invalid('Local Electron artifact escaped its managed workspace.');
  const artifactStat = fs.lstatSync(artifact, { throwIfNoEntry: false });
  if (!artifactStat?.isDirectory() || artifactStat.isSymbolicLink()) invalid('Local Electron artifact is unavailable.');
  safeFile(executable, 512 * 1024 * 1024);
  return { receipt, artifact, executable };
}

/** With `app`, a bundle built for another name or icon reads as not built. */
export function readElectronLocalArtifactStatus(appId: string, source: NativeSourceManifest, verifyMain = false, app?: AppIdentity): LocalElectronArtifactStatus {
  const { receiptFile } = pathsFor(appId, source.sourceHash);
  if (!fs.existsSync(receiptFile)) return publicStatus(appId, source);
  const { receipt, executable } = artifactReceipt(appId, source);
  if (verifyMain && sha256File(executable) !== receipt.mainBinaryHash) invalid('Local Electron artifact executable does not match its receipt.');
  if (app && receipt.identityHash !== appIdentityHash(app)) return publicStatus(appId, source);
  return publicStatus(appId, source, receipt);
}

export async function prepareElectronLocalArtifactBuild(
  app: InstalledAppRecord,
  source: NativeSourceManifest,
  confirmed: boolean,
): Promise<{ artifact: LocalElectronArtifactStatus; buildPlan?: LocalElectronArtifactBuildPlan }> {
  if (process.platform !== 'darwin' && !(process.platform === 'win32' && process.arch === 'x64')) invalid('Local Electron app artifacts require macOS or Windows x64.', 'installed_app_local_artifact_platform_unsupported');
  const dependency = readElectronDependencyStatus(app.id, source);
  if (!dependency.ready) invalid('Frozen Electron dependencies are not ready.', 'installed_app_dependency_prepare_required');
  const existing = readElectronLocalArtifactStatus(app.id, source, true, app);
  if (existing.ready) return { artifact: existing };
  if (!confirmed) invalid('Explicit local Electron build confirmation is required.', 'installed_app_local_artifact_confirmation_required');
  const runtime = await prepareElectronAdapterRuntime(app.id, source);
  if (!runtime.ready || !runtime.binaryHash) invalid('Verified Electron runtime is unavailable.', 'installed_app_electron_runtime_prepare_required');
  const runtimeSource = electronLocalArtifactRuntime(app.id, source);
  const owned = pathsFor(app.id, source.sourceHash);
  writeJsonAtomic(owned.consentFile, {
    version: 1, appId: app.id, sourceHash: source.sourceHash, lockHash: dependency.lockHash,
    adapterId: source.adapterId, adapterVersion: source.adapterVersion,
    binaryHash: runtimeSource.binaryHash, acceptedAt: new Date().toISOString(),
  });
  return {
    artifact: existing,
    buildPlan: {
      version: 1,
      runtime: 'electron',
      appId: app.id,
      title: app.title,
      storageOwnerName: storageOwnerName(),
      icon: app.icon,
      sourceHash: source.sourceHash,
      identityHash: appIdentityHash(app),
      lockHash: dependency.lockHash,
      binaryHash: runtimeSource.binaryHash,
      adapterId: 'cortex-electron-v1',
      adapterVersion: source.adapterVersion,
      platform: process.platform as 'darwin' | 'win32',
      architecture: process.arch,
      bundleId: bundleId(app.id),
      sourceRoot: owned.sourceRoot,
      revisionRoot: owned.revisionRoot,
      runtimeBundle: runtimeSource.runtimeBundle,
      artifactRoot: owned.artifactRoot,
      receiptFile: owned.receiptFile,
      bunExecutable: resolveCortexBunExecutable(),
      packageManager: CORTEX_NATIVE_PACKAGE_MANAGER,
      buildScript: CORTEX_NATIVE_BUILD_SCRIPT,
      env: sanitizedElectronDependencyEnv(owned.revisionRoot),
      files: source.files,
    },
  };
}

export function completeElectronLocalArtifactBuild(app: InstalledAppRecord, source: NativeSourceManifest): LocalElectronArtifactStatus {
  return readElectronLocalArtifactStatus(app.id, source, true, app);
}

export function prepareElectronNativeInstall(app: InstalledAppRecord, source: NativeSourceManifest, confirmed: boolean): {
  runtime: InstalledAppRuntimeRecord | null;
  installPlan?: LocalElectronInstallPlan;
} {
  const { receipt, artifact, executable } = artifactReceipt(app.id, source);
  if (sha256File(executable) !== receipt.mainBinaryHash) invalid('Local Electron artifact executable does not match its receipt.');
  if (app.runtime?.kind === 'electron' && app.runtime.sourceHash === source.sourceHash && app.runtime.artifactHash === receipt.artifactHash) {
    return { runtime: app.runtime };
  }
  if (!confirmed) invalid('Explicit local Electron install confirmation is required.', 'installed_app_native_install_confirmation_required');
  return {
    runtime: app.runtime ?? null,
    installPlan: {
      version: 1,
      runtime: 'electron',
      appId: app.id,
      title: app.title,
      sourceHash: receipt.sourceHash,
      lockHash: receipt.lockHash,
      binaryHash: receipt.binaryHash,
      artifactHash: receipt.artifactHash,
      adapterId: receipt.adapterId,
      adapterVersion: receipt.adapterVersion,
      platform: receipt.platform,
      architecture: receipt.architecture,
      bundleId: receipt.bundleId,
      productName: receipt.productName,
      artifactBundle: artifact,
      executableRelative: receipt.executableRelative,
      installReceiptFile: installedAppNativeInstallReceiptFile(app.id),
    },
  };
}

function parseNativeInstallReceipt(value: unknown, app: InstalledAppRecord, source: NativeSourceManifest): NativeInstallReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Native install receipt is invalid.');
  const input = value as Record<string, unknown>;
  const local = artifactReceipt(app.id, source).receipt;
  if (input.version !== 1 || input.receiptVersion !== 1 || input.appId !== app.id || input.runtime !== 'electron'
    || input.adapterId !== local.adapterId || input.adapterVersion !== local.adapterVersion
    || input.sourceHash !== local.sourceHash || input.lockHash !== local.lockHash || input.binaryHash !== local.binaryHash
    || input.artifactHash !== local.artifactHash || input.bundleId !== local.bundleId || input.productName !== local.productName
    || input.architecture !== local.architecture || typeof input.installedBundleName !== 'string'
    || (local.platform === 'win32' ? input.platform !== 'win32' || input.installedBundleName !== 'app' : !input.installedBundleName.endsWith('.app'))
    || typeof input.executableRelative !== 'string' || path.posix.isAbsolute(input.executableRelative)
    || path.posix.normalize(input.executableRelative) !== input.executableRelative || input.executableRelative.startsWith('../')
    || typeof input.installedAt !== 'string' || !Number.isFinite(Date.parse(input.installedAt))
    || typeof input.validatedAt !== 'string' || !Number.isFinite(Date.parse(input.validatedAt))) invalid('Native install receipt does not match the verified local artifact.');
  return input as unknown as NativeInstallReceipt;
}

export function completeElectronNativeInstall(app: InstalledAppRecord, source: NativeSourceManifest): InstalledAppRuntimeRecord {
  const file = installedAppNativeInstallReceiptFile(app.id);
  const receipt = parseNativeInstallReceipt(readJson(file), app, source);
  return {
    kind: 'electron',
    adapterId: receipt.adapterId,
    adapterVersion: receipt.adapterVersion,
    sourceHash: receipt.sourceHash,
    lockHash: receipt.lockHash,
    binaryHash: receipt.binaryHash,
    artifactHash: receipt.artifactHash,
    bundleId: receipt.bundleId,
    productName: receipt.productName,
    architecture: receipt.architecture,
    receiptVersion: 1,
    installedAt: receipt.installedAt,
    validatedAt: receipt.validatedAt,
  };
}

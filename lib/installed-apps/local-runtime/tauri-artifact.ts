import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import type { InstalledAppRecord, InstalledAppRuntimeRecord } from '../types';
import { installedAppNativeInstallReceiptFile } from '../paths';
import { InstalledAppError } from '../errors';
import { appIdentityHash, type AppIdentity } from './artifact-identity';
import { readTauriDependencyStatus, resolveTauriToolchain, sanitizedTauriDependencyEnv, tauriLockHash } from './tauri-dependencies';
import { CORTEX_NATIVE_BUILD_SCRIPT, CORTEX_NATIVE_PACKAGE_MANAGER, resolveCortexBunExecutable } from './package-contract';
import type { LocalTauriArtifactBuildPlan, LocalTauriArtifactStatus, LocalTauriInstallPlan, NativeSourceManifest } from './types';
import { tauriWorkspaceRevisionRoot, tauriWorkspaceSourceRoot } from './workspace';

const HASH = /^[a-f0-9]{64}$/;

interface TauriArtifactReceipt {
  version: 1;
  appId: string;
  runtime: 'tauri';
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  sourceHash: string;
  /** Absent on bundles built before name and icon were tracked. */
  identityHash?: string;
  lockHash: string;
  binaryHash: string;
  platform: 'darwin';
  architecture: string;
  bundleId: string;
  productName: string;
  artifactRelative: string;
  executableRelative: string;
  artifactHash: string;
  fileCount: number;
  totalBytes: number;
  signature: 'adhoc';
  builtAt: string;
}

interface NativeInstallReceipt extends Omit<TauriArtifactReceipt, 'artifactRelative' | 'fileCount' | 'totalBytes' | 'signature' | 'builtAt'> {
  receiptVersion: 1;
  installedBundleName: string;
  installedAt: string;
  validatedAt: string;
}

function invalid(message: string, code = 'installed_app_tauri_artifact_invalid', status = 409): never {
  throw new InstalledAppError(message, code, status);
}

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function safeFile(file: string, maximum = 512 * 1024 * 1024): fs.Stats {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maximum) invalid('Local Tauri artifact state is unsafe.');
  return stat;
}

function readJson(file: string): unknown {
  safeFile(file, 256 * 1024);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { invalid('Local Tauri artifact receipt is invalid.'); }
}

function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function pathsFor(appId: string, sourceHash: string) {
  const revisionRoot = tauriWorkspaceRevisionRoot(appId, sourceHash);
  return {
    revisionRoot,
    sourceRoot: tauriWorkspaceSourceRoot(appId, sourceHash),
    targetRoot: path.join(revisionRoot, 'cargo-target'),
    artifactRoot: path.join(revisionRoot, 'local-artifact'),
    receiptFile: path.join(revisionRoot, 'local-artifact.json'),
    consentFile: path.join(revisionRoot, 'local-build-consent.json'),
  };
}

function bundleId(appId: string): string {
  return `${ACTIVE_PRODUCT_PROFILE.appId}.miniapp.${appId}`;
}

function safeProductName(value: string): string {
  const normalized = value.replace(/[\0\r\n/:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return normalized || 'Cortex Mini App';
}

function needsDefaultWindow(source: NativeSourceManifest): boolean {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(source.projectRoot, 'src-tauri', 'tauri.conf.json'), 'utf8')) as { app?: { windows?: unknown } };
    return !Array.isArray(config.app?.windows) || config.app.windows.length === 0;
  } catch { invalid('Tauri window configuration is unavailable.'); }
}

function parseReceipt(value: unknown, appId: string, source: NativeSourceManifest): TauriArtifactReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const dependency = readTauriDependencyStatus(appId, source);
  if (input.version !== 1 || input.appId !== appId || input.runtime !== 'tauri'
    || input.adapterId !== 'cortex-tauri-v1' || input.adapterVersion !== source.adapterVersion
    || input.sourceHash !== source.sourceHash || input.lockHash !== dependency.lockHash
    || typeof input.binaryHash !== 'string' || !HASH.test(input.binaryHash)
    || input.platform !== 'darwin' || input.architecture !== process.arch
    || input.bundleId !== bundleId(appId) || typeof input.productName !== 'string' || !input.productName
    || typeof input.artifactRelative !== 'string' || path.posix.isAbsolute(input.artifactRelative) || path.posix.normalize(input.artifactRelative) !== input.artifactRelative
    || typeof input.executableRelative !== 'string' || path.posix.isAbsolute(input.executableRelative) || path.posix.normalize(input.executableRelative) !== input.executableRelative
    || typeof input.artifactHash !== 'string' || !HASH.test(input.artifactHash)
    || !Number.isSafeInteger(input.fileCount) || Number(input.fileCount) < 1
    || !Number.isSafeInteger(input.totalBytes) || Number(input.totalBytes) < 1
    || input.signature !== 'adhoc' || typeof input.builtAt !== 'string' || !Number.isFinite(Date.parse(input.builtAt))) return null;
  return input as unknown as TauriArtifactReceipt;
}

function artifactReceipt(appId: string, source: NativeSourceManifest): { receipt: TauriArtifactReceipt; artifact: string; executable: string } {
  const { revisionRoot, receiptFile } = pathsFor(appId, source.sourceHash);
  if (!fs.existsSync(receiptFile)) invalid('Verified local Tauri artifact is unavailable.', 'installed_app_local_artifact_required');
  const receipt = parseReceipt(readJson(receiptFile), appId, source);
  if (!receipt) invalid('Local Tauri artifact receipt does not match the trusted source.');
  const artifact = path.join(revisionRoot, ...receipt.artifactRelative.split('/'));
  const executable = path.join(artifact, ...receipt.executableRelative.split('/'));
  const artifactStat = fs.lstatSync(artifact, { throwIfNoEntry: false });
  if (!inside(artifact, revisionRoot) || !inside(executable, artifact) || !artifactStat?.isDirectory() || artifactStat.isSymbolicLink()) {
    invalid('Local Tauri artifact escaped its managed workspace.');
  }
  safeFile(executable);
  return { receipt, artifact, executable };
}

function publicStatus(source: NativeSourceManifest, receipt?: TauriArtifactReceipt | null): LocalTauriArtifactStatus {
  return {
    ready: !!receipt, sourceHash: source.sourceHash, lockHash: receipt?.lockHash || tauriLockHash(source),
    adapterId: 'cortex-tauri-v1', adapterVersion: source.adapterVersion,
    platform: process.platform, architecture: process.arch,
    ...(receipt ? {
      bundleId: receipt.bundleId, productName: receipt.productName, artifactHash: receipt.artifactHash,
      binaryHash: receipt.binaryHash, fileCount: receipt.fileCount, totalBytes: receipt.totalBytes,
      signature: receipt.signature, builtAt: receipt.builtAt,
    } : {}),
  };
}

/** With `app`, a bundle built for another name or icon reads as not built. */
export function readTauriLocalArtifactStatus(appId: string, source: NativeSourceManifest, verifyBinary = false, app?: AppIdentity): LocalTauriArtifactStatus {
  const { receiptFile } = pathsFor(appId, source.sourceHash);
  if (!fs.existsSync(receiptFile)) return publicStatus(source);
  const { receipt, executable } = artifactReceipt(appId, source);
  if (verifyBinary && sha256File(executable) !== receipt.binaryHash) invalid('Local Tauri executable does not match its receipt.');
  if (app && receipt.identityHash !== appIdentityHash(app)) return publicStatus(source);
  return publicStatus(source, receipt);
}

export function prepareTauriLocalArtifactBuild(app: InstalledAppRecord, source: NativeSourceManifest, confirmed: boolean): {
  artifact: LocalTauriArtifactStatus;
  buildPlan?: LocalTauriArtifactBuildPlan;
} {
  if (process.platform !== 'darwin') invalid('Local Tauri app artifacts are currently available on macOS only.', 'installed_app_local_artifact_platform_unsupported');
  const dependency = readTauriDependencyStatus(app.id, source);
  if (!dependency.ready) invalid('Frozen Tauri dependencies are not ready.', 'installed_app_dependency_prepare_required');
  const existing = readTauriLocalArtifactStatus(app.id, source, true, app);
  if (existing.ready) return { artifact: existing };
  if (!confirmed) invalid('Explicit local Tauri build confirmation is required.', 'installed_app_local_artifact_confirmation_required');
  const owned = pathsFor(app.id, source.sourceHash);
  const cliScript = path.join(owned.sourceRoot, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  safeFile(cliScript, 4 * 1024 * 1024);
  const toolchain = resolveTauriToolchain();
  const env = sanitizedTauriDependencyEnv(owned.revisionRoot);
  env.RUSTC = toolchain.rustc;
  env.CARGO_TARGET_DIR = owned.targetRoot;
  env.PATH = `${path.dirname(toolchain.cargo)}${path.delimiter}${env.PATH || ''}`;
  const bunExecutable = resolveCortexBunExecutable();
  fs.writeFileSync(owned.consentFile, `${JSON.stringify({
    version: 1, appId: app.id, runtime: 'tauri', sourceHash: source.sourceHash, lockHash: dependency.lockHash,
    adapterId: source.adapterId, adapterVersion: source.adapterVersion, acceptedAt: new Date().toISOString(),
  }, null, 2)}\n`, { mode: 0o600 });
  return {
    artifact: existing,
    buildPlan: {
      version: 1, runtime: 'tauri', appId: app.id, title: app.title,
      icon: app.icon,
      sourceHash: source.sourceHash, identityHash: appIdentityHash(app), lockHash: dependency.lockHash,
      adapterId: 'cortex-tauri-v1', adapterVersion: source.adapterVersion,
      platform: 'darwin', architecture: process.arch, bundleId: bundleId(app.id),
      productName: safeProductName(app.title), sourceRoot: owned.sourceRoot, revisionRoot: owned.revisionRoot,
      targetRoot: owned.targetRoot, artifactRoot: owned.artifactRoot, receiptFile: owned.receiptFile,
      bunExecutable, packageManager: CORTEX_NATIVE_PACKAGE_MANAGER, buildScript: CORTEX_NATIVE_BUILD_SCRIPT,
      cliScript, cargoExecutable: toolchain.cargo, rustcExecutable: toolchain.rustc, env,
      frontendRoot: path.join(owned.revisionRoot, 'frontend-dist'),
      defaultWindow: needsDefaultWindow(source),
    },
  };
}

export function completeTauriLocalArtifactBuild(app: InstalledAppRecord, source: NativeSourceManifest): LocalTauriArtifactStatus {
  return readTauriLocalArtifactStatus(app.id, source, true, app);
}

export function tauriLocalArtifactExecutable(appId: string, source: NativeSourceManifest) {
  const value = artifactReceipt(appId, source);
  if (sha256File(value.executable) !== value.receipt.binaryHash) invalid('Local Tauri executable does not match its receipt.');
  return value;
}

export function prepareTauriNativeInstall(app: InstalledAppRecord, source: NativeSourceManifest, confirmed: boolean): {
  runtime: InstalledAppRuntimeRecord | null;
  installPlan?: LocalTauriInstallPlan;
} {
  const { receipt, artifact, executable } = tauriLocalArtifactExecutable(app.id, source);
  if (app.runtime?.kind === 'tauri' && app.runtime.sourceHash === source.sourceHash && app.runtime.artifactHash === receipt.artifactHash) return { runtime: app.runtime };
  if (!confirmed) invalid('Explicit local Tauri install confirmation is required.', 'installed_app_native_install_confirmation_required');
  return {
    runtime: app.runtime ?? null,
    installPlan: {
      version: 1, runtime: 'tauri', appId: app.id, title: app.title, sourceHash: receipt.sourceHash,
      lockHash: receipt.lockHash, binaryHash: sha256File(executable), artifactHash: receipt.artifactHash,
      adapterId: receipt.adapterId, adapterVersion: receipt.adapterVersion, platform: 'darwin',
      architecture: receipt.architecture, bundleId: receipt.bundleId, productName: receipt.productName,
      artifactBundle: artifact, executableRelative: receipt.executableRelative,
      installReceiptFile: installedAppNativeInstallReceiptFile(app.id),
    },
  };
}

export function completeTauriNativeInstall(app: InstalledAppRecord, source: NativeSourceManifest): InstalledAppRuntimeRecord {
  const local = artifactReceipt(app.id, source).receipt;
  const input = readJson(installedAppNativeInstallReceiptFile(app.id)) as Record<string, unknown>;
  if (input.version !== 1 || input.receiptVersion !== 1 || input.appId !== app.id || input.runtime !== 'tauri'
    || input.adapterId !== local.adapterId || input.adapterVersion !== local.adapterVersion
    || input.sourceHash !== local.sourceHash || input.lockHash !== local.lockHash || input.binaryHash !== local.binaryHash
    || input.artifactHash !== local.artifactHash || input.bundleId !== local.bundleId || input.productName !== local.productName
    || input.architecture !== local.architecture || typeof input.installedAt !== 'string' || !Number.isFinite(Date.parse(input.installedAt))
    || typeof input.validatedAt !== 'string' || !Number.isFinite(Date.parse(input.validatedAt))) invalid('Native Tauri install receipt does not match the verified artifact.');
  const receipt = input as unknown as NativeInstallReceipt;
  return {
    kind: 'tauri', adapterId: receipt.adapterId, adapterVersion: receipt.adapterVersion,
    sourceHash: receipt.sourceHash, lockHash: receipt.lockHash, binaryHash: receipt.binaryHash,
    artifactHash: receipt.artifactHash, bundleId: receipt.bundleId, productName: receipt.productName,
    architecture: receipt.architecture, receiptVersion: 1, installedAt: receipt.installedAt, validatedAt: receipt.validatedAt,
  };
}

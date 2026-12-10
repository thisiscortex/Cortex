import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { InstalledAppError } from '../errors';
import { readTauriDependencyStatus, resolveTauriToolchain, sanitizedTauriDependencyEnv } from './tauri-dependencies';
import { readTauriLocalArtifactStatus, tauriLocalArtifactExecutable } from './tauri-artifact';
import { CORTEX_NATIVE_PACKAGE_MANAGER, CORTEX_NATIVE_RUN_SCRIPT, resolveCortexBunExecutable } from './package-contract';
import type { LocalElectronLaunchPlan, LocalTauriAdapterRuntimeStatus, NativeSourceManifest } from './types';
import { tauriWorkspaceRevisionRoot, tauriWorkspaceSourceRoot } from './workspace';

interface ConsentReceipt {
  version: 1;
  appId: string;
  runtime: 'tauri';
  adapterId: 'cortex-tauri-v1';
  adapterVersion: string;
  sourceHash: string;
  lockHash: string;
  binaryHash: string;
  artifactHash: string;
  consentedAt: string;
}

function invalid(message: string, code = 'installed_app_tauri_runtime_invalid', status = 409): never {
  throw new InstalledAppError(message, code, status);
}

function consentFile(appId: string, source: NativeSourceManifest): string {
  return path.join(tauriWorkspaceRevisionRoot(appId, source.sourceHash), 'dev-consent.json');
}

function readConsent(appId: string, source: NativeSourceManifest): ConsentReceipt | null {
  const file = consentFile(appId, source);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) invalid('Tauri native-run consent is unsafe.');
  let value: Record<string, unknown>;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>; }
  catch { invalid('Tauri native-run consent is invalid.'); }
  const artifact = readTauriLocalArtifactStatus(appId, source, true);
  if (value.version !== 1 || value.appId !== appId || value.runtime !== 'tauri' || value.adapterId !== 'cortex-tauri-v1'
    || value.adapterVersion !== source.adapterVersion || value.sourceHash !== source.sourceHash
    || value.lockHash !== artifact.lockHash || value.binaryHash !== artifact.binaryHash || value.artifactHash !== artifact.artifactHash
    || typeof value.consentedAt !== 'string' || !Number.isFinite(Date.parse(value.consentedAt))) invalid('Tauri native-run consent does not match the verified artifact.');
  return value as unknown as ConsentReceipt;
}

export function readTauriAdapterRuntimeStatus(appId: string, source: NativeSourceManifest): LocalTauriAdapterRuntimeStatus {
  const dependency = readTauriDependencyStatus(appId, source);
  const artifact = readTauriLocalArtifactStatus(appId, source, true);
  const consent = artifact.ready ? readConsent(appId, source) : null;
  return {
    ready: artifact.ready, consented: !!consent, sourceHash: source.sourceHash, lockHash: dependency.lockHash,
    adapterId: 'cortex-tauri-v1', adapterVersion: source.adapterVersion,
    cargoVersion: dependency.cargoVersion || '', rustcVersion: dependency.rustcVersion || '',
    platform: process.platform, architecture: process.arch,
    ...(artifact.binaryHash ? { binaryHash: artifact.binaryHash } : {}),
    ...(artifact.artifactHash ? { artifactHash: artifact.artifactHash } : {}),
    ...(artifact.builtAt ? { preparedAt: artifact.builtAt } : {}),
    ...(consent ? { consentedAt: consent.consentedAt } : {}),
  };
}

export function acceptTauriDevRun(appId: string, source: NativeSourceManifest): LocalTauriAdapterRuntimeStatus {
  const artifact = readTauriLocalArtifactStatus(appId, source, true);
  if (!artifact.ready || !artifact.binaryHash || !artifact.artifactHash) invalid('Verified Tauri app is unavailable.', 'installed_app_local_artifact_required');
  const value: ConsentReceipt = {
    version: 1, appId, runtime: 'tauri', adapterId: 'cortex-tauri-v1', adapterVersion: source.adapterVersion,
    sourceHash: source.sourceHash, lockHash: artifact.lockHash, binaryHash: artifact.binaryHash,
    artifactHash: artifact.artifactHash, consentedAt: new Date().toISOString(),
  };
  const file = consentFile(appId, source);
  const temporary = path.join(path.dirname(file), `.dev-consent-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows. */ }
  return readTauriAdapterRuntimeStatus(appId, source);
}

export function tauriDevLaunchPlan(appId: string, source: NativeSourceManifest): LocalElectronLaunchPlan {
  const status = readTauriAdapterRuntimeStatus(appId, source);
  if (!status.ready || !status.consented || !status.binaryHash) invalid('Exact Tauri native-run consent is required.', 'installed_app_native_run_consent_required');
  const value = tauriLocalArtifactExecutable(appId, source);
  const revisionRoot = tauriWorkspaceRevisionRoot(appId, source.sourceHash);
  const sourceRoot = tauriWorkspaceSourceRoot(appId, source.sourceHash);
  const toolchain = resolveTauriToolchain();
  const env: NodeJS.ProcessEnv = { ...sanitizedTauriDependencyEnv(revisionRoot), NODE_ENV: 'development' };
  env.RUSTC = toolchain.rustc;
  env.PATH = `${path.dirname(toolchain.cargo)}${path.delimiter}${env.PATH || ''}`;
  env.RUST_LOG = 'info';
  env.RUST_BACKTRACE = '1';
  return {
    runtime: 'tauri', packageManager: CORTEX_NATIVE_PACKAGE_MANAGER, script: CORTEX_NATIVE_RUN_SCRIPT,
    executable: resolveCortexBunExecutable(), args: ['run', CORTEX_NATIVE_RUN_SCRIPT], cwd: sourceRoot,
    logFile: path.join(revisionRoot, 'native-debug.log'), env,
    sourceHash: source.sourceHash, lockHash: value.receipt.lockHash, binaryHash: value.receipt.binaryHash,
  };
}

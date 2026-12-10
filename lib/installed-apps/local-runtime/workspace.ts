import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { InstalledAppError } from '../errors';
import {
  INSTALLED_APPS_NATIVE_TRUST_DIR,
  INSTALLED_APPS_NATIVE_WORKSPACES_DIR,
  installedAppNativeTrustFile,
  installedAppNativeWorkspaceRoot,
} from '../paths';
import type { LocalRuntimeKind, LocalRuntimePreparationStatus, NativeSourceFile, NativeSourceManifest } from './types';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;

interface NativeTrustReceipt {
  version: 1;
  appId: string;
  runtime: LocalRuntimeKind;
  adapterId: NativeSourceManifest['adapterId'];
  adapterVersion: string;
  sourceHash: string;
  fileCount: number;
  totalBytes: number;
  acceptedAt: string;
}

interface WorkspaceReceipt extends NativeTrustReceipt { preparedAt: string; }

function invalid(message: string, code = 'installed_app_native_workspace_invalid'): never {
  throw new InstalledAppError(message, code, 409);
}

function safeId(id: string): string {
  if (!ID.test(id)) invalid('Installed app identity is invalid.');
  return id;
}

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function readJson(file: string): unknown {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) invalid('Native runtime receipt is invalid.');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function receipt(value: unknown, appId: string, source?: Pick<NativeSourceManifest, 'runtime' | 'adapterId' | 'adapterVersion' | 'sourceHash'>): WorkspaceReceipt | NativeTrustReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const pair = (input.runtime === 'electron' && input.adapterId === 'cortex-electron-v1')
    || (input.runtime === 'tauri' && input.adapterId === 'cortex-tauri-v1');
  if (input.version !== 1 || input.appId !== appId || !pair || typeof input.adapterVersion !== 'string'
    || typeof input.sourceHash !== 'string' || !HASH.test(input.sourceHash)
    || (source && (input.runtime !== source.runtime || input.adapterId !== source.adapterId
      || input.adapterVersion !== source.adapterVersion || input.sourceHash !== source.sourceHash))
    || !Number.isSafeInteger(input.fileCount) || Number(input.fileCount) < 1
    || !Number.isSafeInteger(input.totalBytes) || Number(input.totalBytes) < 1
    || typeof input.acceptedAt !== 'string' || !Number.isFinite(Date.parse(input.acceptedAt))) return null;
  if (input.preparedAt !== undefined && (typeof input.preparedAt !== 'string' || !Number.isFinite(Date.parse(input.preparedAt)))) return null;
  return input as unknown as WorkspaceReceipt | NativeTrustReceipt;
}

function writeJsonAtomic(file: string, value: object): void {
  ensureDirectory(path.dirname(file));
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows. */ }
}

function ensureDirectory(directory: string): void {
  const parent = path.dirname(directory);
  if (directory !== INSTALLED_APPS_NATIVE_WORKSPACES_DIR && directory !== INSTALLED_APPS_NATIVE_TRUST_DIR
    && (inside(directory, INSTALLED_APPS_NATIVE_WORKSPACES_DIR) || inside(directory, INSTALLED_APPS_NATIVE_TRUST_DIR))) {
    ensureDirectory(parent);
  }
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isDirectory() || stat.isSymbolicLink()) invalid('Native runtime state directory is unsafe.');
    return;
  }
  fs.mkdirSync(directory, { mode: 0o700 });
}

function safeExistingDirectory(directory: string): boolean {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || stat.isSymbolicLink()) invalid('Native runtime state directory is unsafe.');
  return true;
}

function stableSourceBytes(root: string, file: NativeSourceFile): Buffer {
  if (!file.path || file.path.includes('\\') || path.posix.isAbsolute(file.path)
    || path.posix.normalize(file.path) !== file.path || file.path === '..' || file.path.startsWith('../')) invalid('Native source manifest contains an unsafe path.');
  const target = path.join(root, ...file.path.split('/'));
  if (!inside(target, root)) invalid('Native source manifest escaped its root.');
  let initial: fs.Stats;
  try { initial = fs.lstatSync(target); } catch { invalid(`Native source file ${file.path} is unavailable.`); }
  if (!initial.isFile() || initial.isSymbolicLink() || initial.size !== file.size) invalid(`Native source file ${file.path} changed after preflight.`);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  let fd: number;
  try { fd = fs.openSync(target, flags); } catch { invalid(`Native source file ${file.path} could not be opened safely.`); }
  try {
    const before = fs.fstatSync(fd);
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
      || bytes.length !== file.size || hash !== file.sha256) invalid(`Native source file ${file.path} changed after preflight.`);
    return bytes;
  } finally { fs.closeSync(fd); }
}

function statusFromReceipt(value: WorkspaceReceipt | NativeTrustReceipt, prepared: boolean): LocalRuntimePreparationStatus {
  return {
    prepared, trusted: true, stale: false, sourceHash: value.sourceHash,
    adapterId: value.adapterId, adapterVersion: value.adapterVersion,
    fileCount: value.fileCount, totalBytes: value.totalBytes, acceptedAt: value.acceptedAt,
    ...(prepared && 'preparedAt' in value ? { preparedAt: value.preparedAt } : {}),
  };
}

export function readNativeWorkspaceStatus(appIdInput: string, source: NativeSourceManifest): LocalRuntimePreparationStatus {
  const appId = safeId(appIdInput);
  const workspaceRoot = installedAppNativeWorkspaceRoot(appId);
  if (safeExistingDirectory(INSTALLED_APPS_NATIVE_WORKSPACES_DIR) && safeExistingDirectory(workspaceRoot)) {
    const revisionRoot = path.join(workspaceRoot, source.sourceHash);
    if (safeExistingDirectory(revisionRoot)) {
      const value = receipt(readJson(path.join(revisionRoot, 'workspace.json')), appId, source);
      if (value && 'preparedAt' in value) return statusFromReceipt(value, true);
      invalid('Native workspace receipt is invalid.');
    }
  }
  if (safeExistingDirectory(INSTALLED_APPS_NATIVE_TRUST_DIR)) {
    const trustFile = installedAppNativeTrustFile(appId);
    if (fs.existsSync(trustFile)) {
      const value = receipt(readJson(trustFile), appId);
      if (value) return {
        ...statusFromReceipt(value, false),
        stale: value.runtime !== source.runtime || value.adapterId !== source.adapterId
          || value.adapterVersion !== source.adapterVersion || value.sourceHash !== source.sourceHash,
      };
      invalid('Native trust receipt is invalid.');
    }
  }
  return {
    prepared: false, trusted: false, stale: false, sourceHash: source.sourceHash,
    adapterId: source.adapterId, adapterVersion: source.adapterVersion,
    fileCount: source.fileCount, totalBytes: source.totalBytes,
  };
}

export function prepareNativeWorkspace(appIdInput: string, source: NativeSourceManifest): { status: LocalRuntimePreparationStatus; reused: boolean } {
  const appId = safeId(appIdInput);
  const pair = (source.runtime === 'electron' && source.adapterId === 'cortex-electron-v1')
    || (source.runtime === 'tauri' && source.adapterId === 'cortex-tauri-v1');
  if (!pair || !HASH.test(source.sourceHash)) invalid('Native source manifest is invalid.');
  const prior = readNativeWorkspaceStatus(appId, source);
  if (prior.prepared && prior.trusted) return { status: prior, reused: true };
  const acceptedAt = prior.trusted && !prior.stale && prior.acceptedAt ? prior.acceptedAt : new Date().toISOString();
  const preparedAt = new Date().toISOString();
  const trust: NativeTrustReceipt = {
    version: 1, appId, runtime: source.runtime, adapterId: source.adapterId, adapterVersion: source.adapterVersion,
    sourceHash: source.sourceHash, fileCount: source.fileCount, totalBytes: source.totalBytes, acceptedAt,
  };
  const workspaceRoot = installedAppNativeWorkspaceRoot(appId);
  const destination = path.join(workspaceRoot, source.sourceHash);
  const temporary = path.join(workspaceRoot, `.tmp-${process.pid}-${randomUUID()}`);
  ensureDirectory(INSTALLED_APPS_NATIVE_WORKSPACES_DIR);
  ensureDirectory(workspaceRoot);
  const existingDestination = fs.lstatSync(destination, { throwIfNoEntry: false });
  if (existingDestination && (!existingDestination.isDirectory() || existingDestination.isSymbolicLink())) invalid('Native workspace destination is unsafe.');
  fs.mkdirSync(temporary, { mode: 0o700 });
  try {
    for (const file of source.files) {
      const bytes = stableSourceBytes(source.projectRoot, file);
      const sourceRoot = path.join(temporary, 'source');
      const target = path.join(sourceRoot, ...file.path.split('/'));
      if (!inside(target, sourceRoot)) invalid('Native workspace target escaped its root.');
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, bytes, { mode: 0o600, flag: 'wx' });
    }
    const workspaceReceipt: WorkspaceReceipt = { ...trust, preparedAt };
    fs.writeFileSync(path.join(temporary, 'workspace.json'), `${JSON.stringify(workspaceReceipt, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    try { fs.renameSync(temporary, destination); }
    catch (error) {
      if (!fs.existsSync(destination)) throw error;
      fs.rmSync(temporary, { recursive: true, force: true });
      const concurrent = readNativeWorkspaceStatus(appId, source);
      if (!concurrent.prepared) invalid('Native workspace could not be promoted safely.');
      writeJsonAtomic(installedAppNativeTrustFile(appId), trust);
      return { status: concurrent, reused: true };
    }
    writeJsonAtomic(installedAppNativeTrustFile(appId), trust);
    writeJsonAtomic(path.join(workspaceRoot, 'current.json'), {
      version: 1, appId, runtime: source.runtime, adapterId: source.adapterId,
      adapterVersion: source.adapterVersion, sourceHash: source.sourceHash, preparedAt,
    });
    return { status: statusFromReceipt(workspaceReceipt, true), reused: false };
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    if (error instanceof InstalledAppError) throw error;
    throw new InstalledAppError('Cortex could not prepare the managed native workspace.', 'installed_app_native_workspace_failed', 500);
  }
}

export function nativeWorkspaceRoots(): { workspaces: string; trust: string } {
  return { workspaces: INSTALLED_APPS_NATIVE_WORKSPACES_DIR, trust: INSTALLED_APPS_NATIVE_TRUST_DIR };
}

export function nativeWorkspaceRevisionRoot(appIdInput: string, sourceHash: string): string {
  const appId = safeId(appIdInput);
  if (!HASH.test(sourceHash)) invalid('Native source hash is invalid.');
  return path.join(installedAppNativeWorkspaceRoot(appId), sourceHash);
}

export function nativeWorkspaceSourceRoot(appIdInput: string, sourceHash: string): string {
  return path.join(nativeWorkspaceRevisionRoot(appIdInput, sourceHash), 'source');
}

export const readElectronWorkspaceStatus = readNativeWorkspaceStatus;
export const prepareElectronWorkspace = prepareNativeWorkspace;
export const electronWorkspaceRevisionRoot = nativeWorkspaceRevisionRoot;
export const electronWorkspaceSourceRoot = nativeWorkspaceSourceRoot;
export const readTauriWorkspaceStatus = readNativeWorkspaceStatus;
export const prepareTauriWorkspace = prepareNativeWorkspace;
export const tauriWorkspaceRevisionRoot = nativeWorkspaceRevisionRoot;
export const tauriWorkspaceSourceRoot = nativeWorkspaceSourceRoot;

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CUA_DRIVER_ACTIVE_FILE,
  CUA_DRIVER_INSTALLS_DIR,
  CUA_DRIVER_LOGS_DIR,
  CUA_DRIVER_OPERATION_FILE,
  CUA_DRIVER_ROOT,
} from '../paths';
import {
  assertAbsoluteCuaDriverRoot,
  assertSafeCuaDriverId,
  atomicWriteFile,
  atomicWriteJson,
  ensureManagedCuaDriverDirectory,
  fsyncCuaDriverDirectory,
  readBoundedRegularFile,
} from './fs';
import type { CuaDriverActivePin } from './doctor';

// Single on-disk op store, modeled on the phase->percent shape of
// lib/openmontage-installer.ts's INSTALL_PHASES rather than CapForge's full
// job/journal machinery (docs/DATA_AND_STATE.md):
// the HUD ring needs a monotone percent, nothing more. Mutation locking still
// uses the same link(2) no-replace primitive CapForge uses, because two
// concurrent installs writing the same install root is a real hazard even at
// this smaller scale.

const CUA_DRIVER_MUTATION_LOCK_FILE = path.join(CUA_DRIVER_ROOT, 'mutation.lock');
const CUA_DRIVER_INSTALL_LOG_FILE = path.join(CUA_DRIVER_LOGS_DIR, 'install.ndjson');
const INSTALL_LOG_MAX_BYTES = 1024 * 1024;
const INSTALL_LOG_RETAIN_BYTES = 512 * 1024;
const OPERATION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SAFE_CODE = /^[a-z0-9][a-z0-9._-]{0,127}$/;

export type CuaDriverOperationAction = 'install' | 'repair' | 'uninstall';
export type CuaDriverInstallPhase =
  | 'idle'
  | 'preflight'
  | 'downloading'
  | 'extracting'
  | 'verifying_host'
  | 'probing'
  | 'activating'
  | 'removing'
  | 'complete'
  | 'failed'
  | 'cancelled';

const PHASES = new Set<CuaDriverInstallPhase>([
  'idle', 'preflight', 'downloading', 'extracting', 'verifying_host', 'probing',
  'activating', 'removing', 'complete', 'failed', 'cancelled',
]);
const TERMINAL_PHASES = new Set<CuaDriverInstallPhase>(['idle', 'complete', 'failed', 'cancelled']);

export interface CuaDriverOperationStatus {
  schemaVersion: 1;
  operationId: string | null;
  action: CuaDriverOperationAction | null;
  phase: CuaDriverInstallPhase;
  percent: number;
  startedAt: string | null;
  updatedAt: string;
  terminal: boolean;
  bytesDownloaded: number;
  bytesExpected: number;
  safeMessage: string;
  safeErrorCode: string | null;
}

interface CuaDriverMutationLock {
  schemaVersion: 1;
  operationId: string;
  action: CuaDriverOperationAction;
  pid: number;
  startedAt: string;
}

export class CuaDriverOperationError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'CuaDriverOperationError';
  }
}

function now(): string {
  return new Date().toISOString();
}

function safeTimestamp(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function readBoundedJson(filePath: string, maximumBytes: number): unknown {
  const evidence = readBoundedRegularFile(filePath, maximumBytes);
  const source = evidence.bytes.toString('utf8');
  if (!Buffer.from(source, 'utf8').equals(evidence.bytes)) {
    throw new CuaDriverOperationError('A cua-driver state file is not valid UTF-8.', 'state_invalid');
  }
  return JSON.parse(source) as unknown;
}

export function idleCuaDriverOperationStatus(): CuaDriverOperationStatus {
  return {
    schemaVersion: 1,
    operationId: null,
    action: null,
    phase: 'idle',
    percent: 0,
    startedAt: null,
    updatedAt: now(),
    terminal: true,
    bytesDownloaded: 0,
    bytesExpected: 0,
    safeMessage: 'Idle',
    safeErrorCode: null,
  };
}

function validStatus(value: unknown): value is CuaDriverOperationStatus {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CuaDriverOperationStatus>;
  const keys = Object.keys(value).sort();
  const expectedKeys = [
    'schemaVersion', 'operationId', 'action', 'phase', 'percent', 'startedAt', 'updatedAt',
    'terminal', 'bytesDownloaded', 'bytesExpected', 'safeMessage', 'safeErrorCode',
  ].sort();
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) return false;
  if (!PHASES.has(item.phase as CuaDriverInstallPhase)) return false;
  const phase = item.phase as CuaDriverInstallPhase;
  const terminal = item.terminal === true;
  return item.schemaVersion === 1
    && (item.operationId === null || (typeof item.operationId === 'string' && OPERATION_ID.test(item.operationId)))
    && (item.action === null || item.action === 'install' || item.action === 'repair' || item.action === 'uninstall')
    && Number.isFinite(item.percent) && (item.percent as number) >= 0 && (item.percent as number) <= 100
    && safeTimestamp(item.updatedAt)
    && typeof item.terminal === 'boolean'
    && Number.isSafeInteger(item.bytesDownloaded) && (item.bytesDownloaded as number) >= 0
    && Number.isSafeInteger(item.bytesExpected) && (item.bytesExpected as number) >= 0
    && typeof item.safeMessage === 'string' && item.safeMessage.length > 0 && item.safeMessage.length <= 1000
    && (item.safeErrorCode === null || (typeof item.safeErrorCode === 'string' && SAFE_CODE.test(item.safeErrorCode)))
    && (phase === 'idle'
      ? item.operationId === null && item.action === null && item.startedAt === null && terminal && item.percent === 0
      : item.operationId !== null && item.action !== null && safeTimestamp(item.startedAt))
    && terminal === TERMINAL_PHASES.has(phase)
    && (phase !== 'complete' || item.percent === 100);
}

export function readCuaDriverOperationStatus(): CuaDriverOperationStatus {
  try {
    const value = readBoundedJson(CUA_DRIVER_OPERATION_FILE, 64 * 1024);
    return validStatus(value) ? value : idleCuaDriverOperationStatus();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? idleCuaDriverOperationStatus()
      : idleCuaDriverOperationStatus();
  }
}

function scrubLogMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 1000);
}

function appendCuaDriverInstallLog(status: CuaDriverOperationStatus, message: string): void {
  try {
    ensureManagedCuaDriverDirectory(CUA_DRIVER_ROOT, path.dirname(CUA_DRIVER_INSTALL_LOG_FILE));
    try {
      const stat = fs.lstatSync(CUA_DRIVER_INSTALL_LOG_FILE);
      if (!stat.isFile() || stat.isSymbolicLink()) return;
      if (stat.size > INSTALL_LOG_MAX_BYTES) {
        let descriptor: number | undefined;
        try {
          descriptor = fs.openSync(CUA_DRIVER_INSTALL_LOG_FILE, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
          const opened = fs.fstatSync(descriptor);
          const retainBytes = Math.min(INSTALL_LOG_RETAIN_BYTES, opened.size);
          const buffer = Buffer.alloc(retainBytes);
          const bytesRead = fs.readSync(descriptor, buffer, 0, retainBytes, Math.max(0, opened.size - retainBytes));
          let retained = buffer.subarray(0, bytesRead);
          const firstNewline = retained.indexOf(0x0a);
          if (firstNewline >= 0) retained = retained.subarray(firstNewline + 1);
          atomicWriteFile(CUA_DRIVER_INSTALL_LOG_FILE, retained, 0o600);
        } finally {
          if (descriptor !== undefined) fs.closeSync(descriptor);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return;
    }
    const event = {
      timestamp: now(),
      operationId: status.operationId,
      action: status.action,
      phase: status.phase,
      percent: status.percent,
      message: scrubLogMessage(message),
    };
    const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0);
    const descriptor = fs.openSync(CUA_DRIVER_INSTALL_LOG_FILE, flags, 0o600);
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify(event)}\n`);
    } finally {
      fs.closeSync(descriptor);
    }
  } catch {
    // Logging is best-effort and must not strand the mutation lock.
  }
}

function readMutationLock(): CuaDriverMutationLock | null {
  let stat: fs.Stats;
  try { stat = fs.lstatSync(CUA_DRIVER_MUTATION_LOCK_FILE); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new CuaDriverOperationError('The cua-driver mutation lock is unsafe.', 'lock_invalid');
  }
  const value = readBoundedJson(CUA_DRIVER_MUTATION_LOCK_FILE, 16 * 1024) as Partial<CuaDriverMutationLock>;
  if (
    !value || typeof value !== 'object'
    || value.schemaVersion !== 1
    || typeof value.operationId !== 'string' || !OPERATION_ID.test(value.operationId)
    || (value.action !== 'install' && value.action !== 'repair' && value.action !== 'uninstall')
    || !Number.isSafeInteger(value.pid) || (value.pid || 0) < 1
    || !safeTimestamp(value.startedAt)
  ) {
    throw new CuaDriverOperationError('The cua-driver mutation lock is invalid.', 'lock_invalid');
  }
  return value as CuaDriverMutationLock;
}

function acquireMutationLock(action: CuaDriverOperationAction, operationId: string): void {
  assertAbsoluteCuaDriverRoot(CUA_DRIVER_ROOT);
  ensureManagedCuaDriverDirectory(CUA_DRIVER_ROOT, CUA_DRIVER_ROOT);
  const lock: CuaDriverMutationLock = { schemaVersion: 1, operationId, action, pid: process.pid, startedAt: now() };
  const temporaryLock = path.join(CUA_DRIVER_ROOT, `.mutation.lock.${process.pid}.${crypto.randomUUID()}.tmp`);
  let descriptor: number | undefined;
  let linked = false;
  try {
    descriptor = fs.openSync(temporaryLock, 'wx', 0o600);
    fs.writeFileSync(descriptor, `${JSON.stringify(lock, null, 2)}\n`);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.linkSync(temporaryLock, CUA_DRIVER_MUTATION_LOCK_FILE);
    linked = true;
    fsyncCuaDriverDirectory(CUA_DRIVER_ROOT);
    try {
      fs.unlinkSync(temporaryLock);
      fsyncCuaDriverDirectory(CUA_DRIVER_ROOT);
    } catch {
      // A same-inode temp alias is harmless; the linked lock is authoritative.
    }
  } catch (error) {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* already closed */ }
    }
    if (!linked) {
      try { fs.unlinkSync(temporaryLock); } catch { /* best effort */ }
    }
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new CuaDriverOperationError('Another cua-driver operation is already running.', 'operation_in_progress');
    }
    throw error;
  }
}

function releaseMutationLock(operationId: string): void {
  const lock = readMutationLock();
  if (!lock) return;
  if (lock.operationId !== operationId) {
    throw new CuaDriverOperationError('The cua-driver mutation lock belongs to another operation.', 'lock_owner_mismatch');
  }
  fs.rmSync(CUA_DRIVER_MUTATION_LOCK_FILE, { force: true });
  fsyncCuaDriverDirectory(CUA_DRIVER_ROOT);
}

// An interrupted installer can leave both a valid active receipt and a
// non-terminal download behind. Age alone never proves the owner is gone.
export function recoverInterruptedCuaOperation(): CuaDriverOperationStatus {
  const status = readCuaDriverOperationStatus();
  if (!status.operationId) return status;
  const owner = readMutationLock();
  if (!owner || owner.operationId !== status.operationId || owner.action !== status.action) return status;
  try {
    process.kill(owner.pid, 0);
    return status;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return status;
  }

  // Serialize recovery across Electron/Next processes. Keep the original
  // mutation lock held through the status write. A new operation has its
  // own UUID and cannot be released by a delayed recovery attempt.
  const claim = path.join(CUA_DRIVER_ROOT, '.recover-' + owner.operationId);
  try {
    fs.mkdirSync(claim, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return readCuaDriverOperationStatus();
    throw error;
  }
  try {
    const current = readCuaDriverOperationStatus();
    const lock = readMutationLock();
    if (current.operationId !== owner.operationId || current.action !== owner.action
      || lock?.operationId !== owner.operationId || lock.pid !== owner.pid
      || lock.action !== owner.action || lock.startedAt !== owner.startedAt) return current;
    if (current.terminal) {
      releaseMutationLock(owner.operationId);
      return current;
    }
    return finishCuaDriverOperation(owner.operationId, {
      outcome: 'failed',
      safeErrorCode: 'operation_interrupted',
      safeMessage: 'The previous driver operation ended unexpectedly.',
    });
  } finally {
    fs.rmdirSync(claim);
  }
}

export function beginCuaDriverOperation(action: CuaDriverOperationAction): CuaDriverOperationStatus {
  const existing = recoverInterruptedCuaOperation();
  if (!existing.terminal) {
    throw new CuaDriverOperationError('Another cua-driver operation is already running.', 'operation_in_progress');
  }
  const operationId = crypto.randomUUID();
  acquireMutationLock(action, operationId);
  const timestamp = now();
  const status: CuaDriverOperationStatus = {
    schemaVersion: 1,
    operationId,
    action,
    phase: 'preflight',
    percent: 1,
    startedAt: timestamp,
    updatedAt: timestamp,
    terminal: false,
    bytesDownloaded: 0,
    bytesExpected: 0,
    safeMessage: 'Checking requirements',
    safeErrorCode: null,
  };
  try {
    atomicWriteJson(CUA_DRIVER_OPERATION_FILE, status);
    appendCuaDriverInstallLog(status, 'Operation started');
    return status;
  } catch (error) {
    releaseMutationLock(operationId);
    throw error;
  }
}

export function updateCuaDriverOperation(
  operationId: string,
  patch: Partial<Pick<CuaDriverOperationStatus, 'phase' | 'percent' | 'bytesDownloaded' | 'bytesExpected' | 'safeMessage'>>,
): CuaDriverOperationStatus {
  const current = readCuaDriverOperationStatus();
  if (current.terminal || current.operationId !== operationId) {
    throw new CuaDriverOperationError('The cua-driver operation is no longer active.', 'operation_not_active');
  }
  const percent = patch.percent ?? current.percent;
  if (!Number.isFinite(percent) || percent < current.percent || percent >= 100) {
    throw new CuaDriverOperationError('cua-driver progress must be monotonic and below 100 until completion.', 'invalid_progress');
  }
  if (patch.phase !== undefined && (!PHASES.has(patch.phase) || TERMINAL_PHASES.has(patch.phase))) {
    throw new CuaDriverOperationError('The cua-driver operation phase is invalid.', 'invalid_phase');
  }
  const next: CuaDriverOperationStatus = {
    ...current,
    ...patch,
    percent,
    updatedAt: now(),
    safeErrorCode: null,
    terminal: false,
  };
  atomicWriteJson(CUA_DRIVER_OPERATION_FILE, next);
  appendCuaDriverInstallLog(next, next.safeMessage);
  return next;
}

export function finishCuaDriverOperation(
  operationId: string,
  result: { outcome: 'complete' | 'failed' | 'cancelled'; safeMessage: string; safeErrorCode?: string | null },
): CuaDriverOperationStatus {
  const current = readCuaDriverOperationStatus();
  if (current.terminal || current.operationId !== operationId) {
    throw new CuaDriverOperationError('The cua-driver operation is no longer active.', 'operation_not_active');
  }
  const completed = result.outcome === 'complete';
  const next: CuaDriverOperationStatus = {
    ...current,
    phase: result.outcome,
    percent: completed ? 100 : current.percent,
    updatedAt: now(),
    terminal: true,
    safeMessage: result.safeMessage,
    safeErrorCode: completed ? null : (result.safeErrorCode || 'operation_failed'),
  };
  atomicWriteJson(CUA_DRIVER_OPERATION_FILE, next);
  appendCuaDriverInstallLog(next, next.safeMessage);
  releaseMutationLock(operationId);
  return next;
}

export function abandonCuaDriverOperationBeforeWork(operationId: string, safeErrorCode: string): void {
  if (!OPERATION_ID.test(operationId) || !SAFE_CODE.test(safeErrorCode)) {
    throw new CuaDriverOperationError('The cua-driver preparation failure is invalid.', 'invalid_operation');
  }
  try {
    const current = readCuaDriverOperationStatus();
    if (!current.terminal && current.operationId === operationId) {
      const failed: CuaDriverOperationStatus = {
        ...current,
        phase: 'failed',
        updatedAt: now(),
        terminal: true,
        safeMessage: 'cua-driver preparation failed safely',
        safeErrorCode,
      };
      atomicWriteJson(CUA_DRIVER_OPERATION_FILE, failed);
      appendCuaDriverInstallLog(failed, failed.safeMessage);
    }
  } finally {
    releaseMutationLock(operationId);
  }
}

export function writeCuaDriverActivePin(pin: CuaDriverActivePin): void {
  assertSafeCuaDriverId(pin.descriptorId, 'descriptor id');
  const expected = path.resolve(CUA_DRIVER_INSTALLS_DIR, pin.descriptorId);
  if (path.resolve(pin.installRoot) !== expected) {
    throw new CuaDriverOperationError('The active cua-driver install path escaped managed state.', 'unsafe_active_install');
  }
  atomicWriteJson(CUA_DRIVER_ACTIVE_FILE, pin);
}

export function clearCuaDriverActivePin(): void {
  try {
    const stat = fs.lstatSync(CUA_DRIVER_ACTIVE_FILE);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new CuaDriverOperationError('The cua-driver active pointer is unsafe.', 'unsafe_active_install');
    }
    fs.rmSync(CUA_DRIVER_ACTIVE_FILE);
    fsyncCuaDriverDirectory(path.dirname(CUA_DRIVER_ACTIVE_FILE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

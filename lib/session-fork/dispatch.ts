import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { SESSION_FORKS_DIR } from '@/lib/paths';
import { verifySessionForkFirstSendCapability } from './capability';
import { sessionForkTargetCwd } from './folder-fork';
import { readSessionForkSnapshot } from './snapshot';

export interface SessionForkDispatchLease {
  readonly version: 2;
  readonly state: 'dispatching';
  /** Atomic-claim winner identity; target receipts bind to this exact dispatch. */
  readonly dispatchId: string;
  readonly requestDigest: string;
  readonly provider: EngineKind;
  readonly cwd: string;
  readonly createdAt: string;
}

interface LegacySessionForkDispatchLease {
  readonly version: 1;
  readonly state: 'dispatching';
  readonly requestDigest: string;
  readonly provider: EngineKind;
  readonly cwd: string;
  readonly createdAt: string;
}

export type SessionForkDispatchClaim =
  | { readonly kind: 'claimed'; readonly lease: SessionForkDispatchLease }
  | { readonly kind: 'existing'; readonly lease: SessionForkDispatchLease };

export class SessionForkDispatchError extends Error {
  constructor(readonly code: 'capability_invalid' | 'draft_unavailable' | 'dispatch_conflict' | 'reconciliation_required', message: string) {
    super(message);
    this.name = 'SessionForkDispatchError';
  }
}

function leasePath(root: string, forkId: string): string {
  return path.join(path.resolve(root), forkId, 'dispatch.json');
}

function isProvider(value: unknown): value is EngineKind {
  return ENGINE_KINDS.includes(value as EngineKind);
}

function validCommonLeaseFields(record: Record<string, unknown>): boolean {
  return record.state === 'dispatching'
    && typeof record.requestDigest === 'string' && /^[a-f0-9]{64}$/.test(record.requestDigest)
    && isProvider(record.provider)
    && typeof record.cwd === 'string' && path.isAbsolute(record.cwd) && record.cwd.length <= 8 * 1024
    && typeof record.createdAt === 'string' && Number.isFinite(Date.parse(record.createdAt));
}

function isLease(value: unknown): value is SessionForkDispatchLease {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 7
    && record.version === 2
    && typeof record.dispatchId === 'string' && /^[a-f0-9-]{36}$/.test(record.dispatchId)
    && validCommonLeaseFields(record);
}

function isLegacyLease(value: unknown): value is LegacySessionForkDispatchLease {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 6 && record.version === 1 && validCommonLeaseFields(record);
}

function readLease(filePath: string): SessionForkDispatchLease | LegacySessionForkDispatchLease | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const leaf = fs.lstatSync(filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) throw new Error();
    const lease = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    if (!isLease(lease) && !isLegacyLease(lease)) throw new Error();
    return Object.freeze({ ...lease });
  } catch {
    throw new SessionForkDispatchError('reconciliation_required', 'The fork dispatch record is unreadable.');
  }
}

/** Read the current v2 first-send lease. A legacy v1 record is unresolved by design. */
export function readSessionForkFirstSendDispatch(input: { readonly forkId: string; readonly root?: string }): SessionForkDispatchLease | null {
  const root = input.root || SESSION_FORKS_DIR;
  // Validate the fork ID and published archive before it becomes a path segment.
  readSessionForkSnapshot({ forkId: input.forkId, root });
  const stored = readLease(leasePath(root, input.forkId));
  if (!stored) return null;
  if (stored.version === 1) {
    throw new SessionForkDispatchError('reconciliation_required', 'The fork has a legacy unresolved dispatch record.');
  }
  return stored;
}

/** Claim a first provider dispatch once. A prior unresolved dispatch must reconcile before retry. */
export function claimSessionForkFirstSend(input: {
  readonly capability: string;
  readonly currentRequestDigest: string;
  readonly root?: string;
  readonly now?: Date;
}): SessionForkDispatchClaim {
  if (!/^[a-f0-9]{64}$/.test(input.currentRequestDigest)) {
    throw new SessionForkDispatchError('capability_invalid', 'The first-send request digest is invalid.');
  }
  const capability = verifySessionForkFirstSendCapability(input.capability);
  if (!capability) throw new SessionForkDispatchError('capability_invalid', 'The first-send capability is invalid or expired.');
  const root = input.root || SESSION_FORKS_DIR;
  const snapshot = readSessionForkSnapshot({ forkId: capability.forkId, root });
  if (sessionForkTargetCwd(capability.forkId, snapshot.manifest, root) !== capability.cwd) {
    throw new SessionForkDispatchError('draft_unavailable', 'The fork draft cannot establish its working directory.');
  }
  const target = leasePath(root, capability.forkId);
  const existing = readLease(target);
  if (existing) {
    if (existing.version === 1) {
      throw new SessionForkDispatchError('reconciliation_required', 'The fork has a legacy unresolved dispatch record.');
    }
    if (existing.requestDigest === input.currentRequestDigest && existing.provider === capability.provider && existing.cwd === capability.cwd) return { kind: 'existing', lease: existing };
    throw new SessionForkDispatchError('reconciliation_required', 'A different first-send dispatch is already unresolved.');
  }
  const lease: SessionForkDispatchLease = Object.freeze({
    version: 2,
    state: 'dispatching',
    dispatchId: randomUUID(),
    requestDigest: input.currentRequestDigest,
    provider: capability.provider,
    cwd: capability.cwd,
    createdAt: (input.now || new Date()).toISOString(),
  });
  const dir = path.dirname(target);
  const staging = path.join(dir, `.dispatch-${randomUUID()}`);
  try {
    fs.writeFileSync(staging, `${JSON.stringify(lease)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.linkSync(staging, target);
    return { kind: 'claimed', lease };
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST') return claimSessionForkFirstSend(input);
    throw new SessionForkDispatchError('dispatch_conflict', 'The fork dispatch claim could not be published.');
  } finally {
    try { fs.unlinkSync(staging); } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw error;
    }
  }
}

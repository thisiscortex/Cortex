import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SESSION_FORKS_DIR } from '@/lib/paths';
import { adoptSessionForkTarget, SessionForkAdoptionError, type SessionForkTargetIdentity } from './adoption';
import { readSessionForkFirstSendDispatch, type SessionForkDispatchLease } from './dispatch';
import { readSessionForkSnapshot } from './snapshot';
import { isSessionForkBoundary } from './types';
import { writePrivateStateFile } from '@/lib/private-state';

export class SessionForkTargetStoreError extends Error {
  constructor(readonly code: 'target_missing' | 'target_corrupt' | 'target_conflict', message: string) {
    super(message);
    this.name = 'SessionForkTargetStoreError';
  }
}

function targetPath(forkId: string, root: string): string {
  return path.join(path.resolve(root), forkId, 'target.json');
}

function displayPath(forkId: string, root: string): string {
  return path.join(path.resolve(root), forkId, 'display.json');
}

function readUserRenamed(forkId: string, root: string): boolean {
  const filePath = displayPath(forkId, root);
  if (!fs.existsSync(filePath)) return false;
  try {
    const leaf = fs.lstatSync(filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) return false;
    const value: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return !!value && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value as Record<string, unknown>).length === 2
      && (value as { version?: unknown }).version === 1
      && (value as { userRenamed?: unknown }).userRenamed === true;
  } catch {
    return false;
  }
}

interface SessionForkTargetReceipt {
  readonly version: 1;
  readonly dispatchId: string;
  readonly requestDigest: string;
  readonly provider: SessionForkDispatchLease['provider'];
  readonly cwd: string;
  readonly target: SessionForkTargetIdentity;
}

export function readDurableSessionForkTarget(input: { readonly forkId: string; readonly root?: string }): SessionForkTargetIdentity | null {
  const root = input.root || SESSION_FORKS_DIR;
  readSessionForkSnapshot({ forkId: input.forkId, root });
  return readTarget(targetPath(input.forkId, root))?.target || null;
}

/** Host-side lineage lookup for a child session whose renderer link is missing (another origin or profile). */
export function findSessionForkByTarget(input: {
  readonly provider: SessionForkTargetIdentity['provider'];
  readonly sessionId: string;
  readonly root?: string;
}): string | null {
  const root = path.resolve(input.root || SESSION_FORKS_DIR);
  let entries: string[];
  try { entries = fs.readdirSync(root); } catch { return null; }
  let newest: { forkId: string; mtimeMs: number } | null = null;
  for (const forkId of entries) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(forkId)) continue;
    const filePath = targetPath(forkId, root);
    try {
      const receipt = readTarget(filePath);
      if (receipt?.target.provider !== input.provider || receipt.target.sessionId !== input.sessionId) continue;
      const mtimeMs = fs.statSync(filePath).mtimeMs;
      if (!newest || mtimeMs > newest.mtimeMs) newest = { forkId, mtimeMs };
    } catch {
      // A corrupt receipt belongs to no child.
    }
  }
  return newest?.forkId ?? null;
}

export interface SessionForkLink {
  readonly forkId: string;
  readonly childSessionId: string;
  readonly parentProvider: SessionForkTargetIdentity['provider'];
  readonly parentSlug: string;
  readonly parentSessionId: string;
  readonly createdAt: number;
  readonly userRenamed?: boolean;
}

/** Record only the display intent for an adopted fork; provider history stays authoritative. */
export function setSessionForkUserRenamed(input: {
  readonly provider: SessionForkTargetIdentity['provider'];
  readonly sessionId: string;
  readonly userRenamed: boolean;
  readonly root?: string;
}): boolean {
  const root = path.resolve(input.root || SESSION_FORKS_DIR);
  const forkId = findSessionForkByTarget({ provider: input.provider, sessionId: input.sessionId, root });
  if (!forkId) return false;
  const receipt = readTarget(targetPath(forkId, root));
  if (receipt?.target.provider !== input.provider || receipt.target.sessionId !== input.sessionId) return false;
  const filePath = displayPath(forkId, root);
  if (input.userRenamed) {
    writePrivateStateFile(filePath, `${JSON.stringify({ version: 1, userRenamed: true })}\n`);
  } else if (fs.existsSync(filePath)) {
    const leaf = fs.lstatSync(filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) throw new SessionForkTargetStoreError('target_corrupt', 'The fork display marker is corrupt.');
    fs.unlinkSync(filePath);
  }
  return true;
}

/** Parents of the named children. Reads receipts and manifests only, never the
 * message archive, so the cost stays small with long forked conversations. */
export function findSessionForkLinks(input: {
  readonly provider: SessionForkTargetIdentity['provider'];
  readonly sessionIds: readonly string[];
  readonly root?: string;
}): SessionForkLink[] {
  const root = path.resolve(input.root || SESSION_FORKS_DIR);
  const wanted = new Set(input.sessionIds);
  let entries: string[];
  try { entries = fs.readdirSync(root); } catch { return []; }
  const newest = new Map<string, SessionForkLink>();
  for (const forkId of entries) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(forkId)) continue;
    const filePath = targetPath(forkId, root);
    try {
      const receipt = readTarget(filePath);
      if (receipt?.target.provider !== input.provider || !wanted.has(receipt.target.sessionId)) continue;
      const manifest: unknown = JSON.parse(fs.readFileSync(path.join(root, forkId, 'manifest.json'), 'utf8'));
      const boundary = (manifest as { boundary?: unknown } | null)?.boundary;
      if (!isSessionForkBoundary(boundary)) continue;
      const createdAt = fs.statSync(filePath).mtimeMs;
      const childSessionId = receipt.target.sessionId;
      const existing = newest.get(childSessionId);
      if (existing && existing.createdAt >= createdAt) continue;
      newest.set(childSessionId, {
        forkId,
        childSessionId,
        parentProvider: boundary.source.provider,
        parentSlug: boundary.source.slug,
        parentSessionId: boundary.source.sessionId,
        createdAt,
        ...(readUserRenamed(forkId, root) ? { userRenamed: true } : {}),
      });
    } catch {
      // A corrupt receipt or manifest belongs to no child.
    }
  }
  return [...newest.values()];
}

function isReceipt(value: unknown): value is SessionForkTargetReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 6
    || record.version !== 1
    || typeof record.dispatchId !== 'string' || !/^[a-f0-9-]{36}$/.test(record.dispatchId)
    || typeof record.requestDigest !== 'string' || !/^[a-f0-9]{64}$/.test(record.requestDigest)
    || typeof record.provider !== 'string'
    || typeof record.cwd !== 'string') return false;
  try {
    return adoptSessionForkTarget(null, record.target as SessionForkTargetIdentity).provider === record.provider
      && adoptSessionForkTarget(null, record.target as SessionForkTargetIdentity).cwd === record.cwd;
  } catch {
    return false;
  }
}

// Windows cannot open or flush a directory handle; the receipt itself is already fsynced.
function fsyncDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  const directoryFd = fs.openSync(directory, 'r');
  try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
}

function readTarget(filePath: string): SessionForkTargetReceipt | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const leaf = fs.lstatSync(filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) throw new Error('not a regular file');
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    if (!isReceipt(value)) throw new Error('invalid target receipt');
    return Object.freeze({ ...value, target: adoptSessionForkTarget(null, value.target) });
  } catch {
    throw new SessionForkTargetStoreError('target_corrupt', 'The fork target receipt is corrupt.');
  }
}

/** Persist exactly one provider-resumable target; caller must have provider proof and own the dispatch lease. */
export function adoptDurableSessionForkTarget(input: {
  readonly forkId: string;
  readonly lease: SessionForkDispatchLease;
  readonly target: SessionForkTargetIdentity;
  readonly root?: string;
}): SessionForkTargetIdentity {
  const root = input.root || SESSION_FORKS_DIR;
  // Establish that this is a published fork id before it becomes a path segment.
  readSessionForkSnapshot({ forkId: input.forkId, root });
  const dispatch = readSessionForkFirstSendDispatch({ forkId: input.forkId, root });
  if (!dispatch
    || dispatch.dispatchId !== input.lease.dispatchId
    || dispatch.requestDigest !== input.lease.requestDigest
    || dispatch.provider !== input.lease.provider
    || dispatch.cwd !== input.lease.cwd) {
    throw new SessionForkTargetStoreError('target_conflict', 'The fork target does not own the current dispatch lease.');
  }
  if (input.target.provider !== dispatch.provider || input.target.cwd !== dispatch.cwd) {
    throw new SessionForkTargetStoreError('target_conflict', 'The fork target does not match its dispatch provider or directory.');
  }
  const filePath = targetPath(input.forkId, root);
  const existing = readTarget(filePath);
  try {
    if (existing && (existing.dispatchId !== dispatch.dispatchId || existing.requestDigest !== dispatch.requestDigest)) {
      throw new SessionForkTargetStoreError('target_conflict', 'The fork target belongs to a different dispatch.');
    }
    const adopted = adoptSessionForkTarget(existing?.target || null, input.target);
    if (existing) return adopted;
    const receipt: SessionForkTargetReceipt = Object.freeze({
      version: 1,
      dispatchId: dispatch.dispatchId,
      requestDigest: dispatch.requestDigest,
      provider: dispatch.provider,
      cwd: dispatch.cwd,
      target: adopted,
    });
    const staging = path.join(path.dirname(filePath), `.target-${randomUUID()}`);
    try {
      fs.writeFileSync(staging, `${JSON.stringify(receipt)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      // Windows flushes only handles opened for writing (FlushFileBuffers).
      const stagedFd = fs.openSync(staging, 'r+');
      try { fs.fsyncSync(stagedFd); } finally { fs.closeSync(stagedFd); }
      fs.linkSync(staging, filePath);
      fsyncDirectory(path.dirname(filePath));
    } finally {
      try { fs.unlinkSync(staging); } catch (unlinkError) {
        if ((unlinkError as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw unlinkError;
      }
    }
    return adopted;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST') return adoptDurableSessionForkTarget(input);
    if (error instanceof SessionForkAdoptionError) throw new SessionForkTargetStoreError('target_conflict', error.message);
    throw error;
  }
}

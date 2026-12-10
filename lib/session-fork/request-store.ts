import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SESSION_FORKS_DIR } from '@/lib/paths';

const REQUEST_STORE_VERSION = 1 as const;

export interface SessionForkRequestReservation {
  readonly version: typeof REQUEST_STORE_VERSION;
  /** A one-way digest of the renderer supplied id; raw request ids are not persisted. */
  readonly requestKey: string;
  /** Canonical server-derived request payload digest. */
  readonly payloadDigest: string;
  readonly forkId: string;
  readonly createdAt: string;
}

export class SessionForkRequestStoreError extends Error {
  constructor(
    readonly code: 'invalid_request' | 'idempotency_conflict' | 'request_corrupt' | 'request_store_failed',
    message: string,
  ) {
    super(message);
    this.name = 'SessionForkRequestStoreError';
  }
}

function validClientRequestId(value: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,255}$/.test(value);
}

function validForkId(value: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(value);
}

function validDigest(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

function requestKeyFor(clientRequestId: string): string {
  return createHash('sha256').update(`cortex-session-fork-request-v1\0${clientRequestId}`, 'utf8').digest('hex');
}

function reservationPath(root: string, requestKey: string): string {
  return path.join(root, 'requests', `${requestKey}.json`);
}

function ensureRequestDirectory(root: string): string {
  const requestDirectory = path.join(path.resolve(root), 'requests');
  fs.mkdirSync(requestDirectory, { recursive: true, mode: 0o700 });
  const leaf = fs.lstatSync(requestDirectory);
  if (!leaf.isDirectory() || leaf.isSymbolicLink()) {
    throw new SessionForkRequestStoreError('request_store_failed', 'The fork request store is not a regular directory.');
  }
  return fs.realpathSync(requestDirectory);
}

function isReservation(value: unknown): value is SessionForkRequestReservation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 5
    && record.version === REQUEST_STORE_VERSION
    && typeof record.requestKey === 'string' && validDigest(record.requestKey)
    && typeof record.payloadDigest === 'string' && validDigest(record.payloadDigest)
    && typeof record.forkId === 'string' && validForkId(record.forkId)
    && typeof record.createdAt === 'string' && Number.isFinite(Date.parse(record.createdAt));
}

function readReservation(filePath: string): SessionForkRequestReservation {
  try {
    const leaf = fs.lstatSync(filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) throw new Error('The reservation is not a regular file.');
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    if (!isReservation(parsed)) throw new Error('The reservation schema is invalid.');
    return Object.freeze({ ...parsed });
  } catch (error) {
    if (error instanceof SessionForkRequestStoreError) throw error;
    throw new SessionForkRequestStoreError('request_corrupt', error instanceof Error ? error.message : 'The fork request reservation is corrupt.');
  }
}

/**
 * Atomically reserve the request before a later snapshot or provider mutation.
 * A hard link makes create-or-read race safe without permitting replacement of
 * a published record. The caller must persist any later operation state under
 * this exact `forkId` rather than choosing a second target on retry.
 */
export function reserveSessionForkRequest(input: {
  readonly clientRequestId: string;
  readonly payloadDigest: string;
  readonly forkId: string;
  readonly root?: string;
  readonly now?: Date;
}): SessionForkRequestReservation {
  if (!validClientRequestId(input.clientRequestId) || !validDigest(input.payloadDigest) || !validForkId(input.forkId)) {
    throw new SessionForkRequestStoreError('invalid_request', 'The fork request reservation is invalid.');
  }
  const requestKey = requestKeyFor(input.clientRequestId);
  const requestDirectory = ensureRequestDirectory(input.root || SESSION_FORKS_DIR);
  const target = reservationPath(path.dirname(requestDirectory), requestKey);
  const candidate: SessionForkRequestReservation = Object.freeze({
    version: REQUEST_STORE_VERSION,
    requestKey,
    payloadDigest: input.payloadDigest,
    forkId: input.forkId,
    createdAt: (input.now || new Date()).toISOString(),
  });
  const staging = path.join(requestDirectory, `.staging-${requestKey}-${randomUUID()}`);
  try {
    fs.writeFileSync(staging, `${JSON.stringify(candidate)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.linkSync(staging, target);
    return candidate;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== 'EEXIST') {
      throw new SessionForkRequestStoreError('request_store_failed', error instanceof Error ? error.message : 'The fork request reservation could not be published.');
    }
    const existing = readReservation(target);
    if (existing.requestKey !== requestKey || existing.payloadDigest !== input.payloadDigest) {
      throw new SessionForkRequestStoreError('idempotency_conflict', 'This fork request id was already used with a different request.');
    }
    return existing;
  } finally {
    try { fs.unlinkSync(staging); } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw error;
    }
  }
}

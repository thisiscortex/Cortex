import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SESSION_FORKS_DIR } from '@/lib/paths';
import type { ChatMessage } from '@/lib/types';
import { sessionForkCanonicalPrefix, sessionForkPrefixDigest } from './boundary';
import { isPortableSessionForkArchive, sessionForkOmissionSummary } from './history';
import { isSessionForkBoundary, isSessionForkOmissionSummary, type SessionForkBoundary, type SessionForkOmissionSummary } from './types';
import type { SessionForkOperationState } from './operation';

export class SessionForkSnapshotError extends Error {
  constructor(
    readonly code: 'invalid_snapshot' | 'stale_boundary' | 'snapshot_exists' | 'snapshot_missing' | 'snapshot_corrupt',
    message: string,
  ) {
    super(message);
    this.name = 'SessionForkSnapshotError';
  }
}

export interface SessionForkSnapshotManifest {
  readonly version: 1;
  readonly forkId: string;
  readonly boundary: SessionForkBoundary;
  /** New archives bind a canonical source directory; old v1 archives may omit it. */
  readonly cwd?: string;
  readonly createdAt: string;
  readonly messagesDigest: string;
  readonly messageCount: number;
  /** Absent only on legacy v1 archives created before fidelity accounting. */
  readonly omissions?: SessionForkOmissionSummary;
  readonly state: Extract<SessionForkOperationState, 'ready_draft'>;
}

function validForkId(value: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(value);
}

/** Atomically publish an immutable, provider-neutral completed-prefix archive. */
export function writeSessionForkSnapshot(input: {
  readonly forkId: string;
  readonly boundary: SessionForkBoundary;
  readonly messages: readonly ChatMessage[];
  readonly cwd?: string;
  readonly root?: string;
  readonly now?: Date;
}): SessionForkSnapshotManifest {
  if (!validForkId(input.forkId) || !isSessionForkBoundary(input.boundary)) {
    throw new SessionForkSnapshotError('invalid_snapshot', 'The fork snapshot identity is invalid.');
  }
  // The published archive is exactly the canonical prefix bytes, and its digest
  // is exactly the boundary's prefix digest, so both come from one computation
  // instead of projecting, serializing and hashing the prefix twice over.
  const prefix = sessionForkCanonicalPrefix(input.messages);
  if (prefix.digest !== input.boundary.prefixDigest) {
    throw new SessionForkSnapshotError('stale_boundary', 'The fork archive no longer matches its boundary digest.');
  }
  if (input.cwd !== undefined && (!path.isAbsolute(input.cwd) || input.cwd.length > 8 * 1024)) {
    throw new SessionForkSnapshotError('invalid_snapshot', 'The fork snapshot working directory is invalid.');
  }
  const root = path.resolve(input.root || SESSION_FORKS_DIR);
  const target = path.join(root, input.forkId);
  if (fs.existsSync(target)) throw new SessionForkSnapshotError('snapshot_exists', 'A fork snapshot with this ID already exists.');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const staging = path.join(root, `.staging-${input.forkId}-${randomUUID()}`);
  const archive = Buffer.from(prefix.canonical, 'utf8');
  const manifest: SessionForkSnapshotManifest = {
    version: 1,
    forkId: input.forkId,
    boundary: input.boundary,
    ...(input.cwd === undefined ? {} : { cwd: path.resolve(input.cwd) }),
    createdAt: (input.now || new Date()).toISOString(),
    messagesDigest: prefix.digest,
    // The portable projection is one row per source row.
    messageCount: input.messages.length,
    omissions: sessionForkOmissionSummary(input.messages),
    state: 'ready_draft',
  };
  try {
    fs.mkdirSync(staging, { mode: 0o700 });
    fs.writeFileSync(path.join(staging, 'messages.json'), archive, { mode: 0o600 });
    fs.writeFileSync(path.join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(staging, target);
    return manifest;
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

/** Read and verify one published archive; staging directories are never readable snapshots. */
export function readSessionForkSnapshot(input: { readonly forkId: string; readonly root?: string }): {
  readonly manifest: SessionForkSnapshotManifest;
  readonly messages: readonly ChatMessage[];
} {
  if (!validForkId(input.forkId)) throw new SessionForkSnapshotError('invalid_snapshot', 'The fork snapshot identity is invalid.');
  const target = path.join(path.resolve(input.root || SESSION_FORKS_DIR), input.forkId);
  let manifest: SessionForkSnapshotManifest;
  let archive: Buffer;
  try {
    const leaf = fs.lstatSync(target);
    if (!leaf.isDirectory() || leaf.isSymbolicLink()) throw new Error('Invalid snapshot directory.');
    const manifestPath = path.join(target, 'manifest.json');
    const archivePath = path.join(target, 'messages.json');
    if (!fs.lstatSync(manifestPath).isFile() || !fs.lstatSync(archivePath).isFile()) throw new Error('Invalid snapshot files.');
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as SessionForkSnapshotManifest;
    archive = fs.readFileSync(archivePath);
  } catch (error) {
    if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new SessionForkSnapshotError('snapshot_missing', 'The fork snapshot was not found.');
    }
    throw new SessionForkSnapshotError('snapshot_corrupt', 'The fork snapshot files are invalid.');
  }
  if (manifest.version !== 1 || manifest.forkId !== input.forkId || manifest.state !== 'ready_draft' || !isSessionForkBoundary(manifest.boundary)
    || !/^[a-f0-9]{64}$/.test(manifest.messagesDigest) || !Number.isSafeInteger(manifest.messageCount) || manifest.messageCount < 0
    || (manifest.cwd !== undefined && (typeof manifest.cwd !== 'string' || !path.isAbsolute(manifest.cwd) || manifest.cwd.length > 8 * 1024))
    || (manifest.omissions !== undefined && !isSessionForkOmissionSummary(manifest.omissions))
    || createHash('sha256').update(archive).digest('hex') !== manifest.messagesDigest) {
    throw new SessionForkSnapshotError('snapshot_corrupt', 'The fork snapshot manifest does not match its archive.');
  }
  let messages: ChatMessage[];
  try {
    const parsed: unknown = JSON.parse(archive.toString('utf8'));
    if (!isPortableSessionForkArchive(parsed) || parsed.length !== manifest.messageCount) throw new Error('Invalid archive JSON.');
    messages = parsed as ChatMessage[];
  } catch {
    throw new SessionForkSnapshotError('snapshot_corrupt', 'The fork snapshot archive is invalid.');
  }
  if (sessionForkPrefixDigest(messages) !== manifest.boundary.prefixDigest) {
    throw new SessionForkSnapshotError('snapshot_corrupt', 'The fork snapshot prefix digest is invalid.');
  }
  return { manifest, messages };
}

import fs from 'node:fs';
import path from 'node:path';
import { SESSION_FORKS_DIR } from '@/lib/paths';
import { readSessionForkSnapshot, type SessionForkSnapshotManifest } from './snapshot';

export class SessionForkFolderError extends Error {
  constructor(
    readonly code: 'source_unavailable' | 'invalid_destination' | 'destination_not_empty' | 'already_copied' | 'copy_failed',
    message: string,
  ) {
    super(message);
    this.name = 'SessionForkFolderError';
  }
}

interface SessionForkFolderRecord {
  readonly version: 1;
  readonly sourceCwd: string;
  readonly destination: string;
  readonly createdAt: string;
}

function recordPath(forkId: string, root: string): string {
  return path.join(path.resolve(root), forkId, 'folder-fork.json');
}

function isNested(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function readRecord(forkId: string, root: string): SessionForkFolderRecord | null {
  try {
    const value = JSON.parse(fs.readFileSync(recordPath(forkId, root), 'utf8')) as SessionForkFolderRecord;
    if (value?.version !== 1 || typeof value.destination !== 'string' || !path.isAbsolute(value.destination)) return null;
    return value;
  } catch {
    return null;
  }
}

/** The directory a fork's child session is bound to: its copied folder, or the parent's own cwd. */
export function sessionForkTargetCwd(forkId: string, manifest: SessionForkSnapshotManifest, root = SESSION_FORKS_DIR): string | undefined {
  return readRecord(forkId, root)?.destination ?? manifest.cwd;
}

export function isSessionForkFolderCopy(forkId: string, root = SESSION_FORKS_DIR): boolean {
  return readRecord(forkId, root) !== null;
}

/** Copy the fork's source directory, as-is, to a new destination and bind the child to it. */
export async function copySessionForkFolder(input: {
  readonly forkId: string;
  readonly destination: string;
  readonly root?: string;
}): Promise<string> {
  const root = input.root || SESSION_FORKS_DIR;
  const { manifest } = readSessionForkSnapshot({ forkId: input.forkId, root });
  const sourceCwd = manifest.cwd;
  if (!sourceCwd) throw new SessionForkFolderError('source_unavailable', 'This fork has no verified source folder.');
  if (readRecord(input.forkId, root)) throw new SessionForkFolderError('already_copied', 'This fork already has its own folder.');
  const destination = path.resolve(input.destination);
  if (!path.isAbsolute(input.destination) || destination.length > 8 * 1024) {
    throw new SessionForkFolderError('invalid_destination', 'The destination folder is invalid.');
  }
  try {
    if (!fs.statSync(sourceCwd).isDirectory()) throw new Error();
  } catch {
    throw new SessionForkFolderError('source_unavailable', 'The source folder could not be found.');
  }
  if (isNested(sourceCwd, destination) || isNested(destination, sourceCwd)) {
    throw new SessionForkFolderError('invalid_destination', 'The destination cannot be inside the source folder (or vice versa).');
  }
  let existing: string[] = [];
  try { existing = fs.readdirSync(destination); } catch { /* fs.cp creates it */ }
  if (existing.length > 0) throw new SessionForkFolderError('destination_not_empty', 'The destination folder is not empty.');
  try {
    await fs.promises.cp(sourceCwd, destination, { recursive: true });
  } catch (error) {
    throw new SessionForkFolderError('copy_failed', error instanceof Error ? error.message : 'Could not copy the project folder.');
  }
  const record: SessionForkFolderRecord = { version: 1, sourceCwd, destination, createdAt: new Date().toISOString() };
  fs.writeFileSync(recordPath(input.forkId, root), `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  return destination;
}

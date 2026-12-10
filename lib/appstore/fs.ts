import crypto from 'crypto';
import { spawnSync } from 'node:child_process';
import fs from 'fs';
import path from 'path';

/**
 * Filesystem primitives shared by every manifest-driven App Store product.
 */

/** Product ids address directories, so they may never contain a path segment. */
const SAFE_APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export class AppStoreFsError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'AppStoreFsError';
  }
}

/** A product id that is safe to interpolate into a path. */
export function assertSafeAppId(value: unknown, label = 'app id'): string {
  if (typeof value !== 'string' || !SAFE_APP_ID.test(value)) {
    throw new AppStoreFsError(`Invalid ${label}.`, 'invalid_app_id');
  }
  return value;
}

/**
 * Join under `root`, refusing anything that escapes it. Manifests carry
 * relative paths written by a third party, so every one of them lands here.
 */
export function resolveInside(root: string, ...parts: string[]): string {
  const base = path.resolve(root);
  const target = path.resolve(base, ...parts);
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
    throw new AppStoreFsError('The path escapes its app directory.', 'path_escape');
  }
  return target;
}

/**
 * Read a regular file with a byte ceiling, refusing symlinks and specials.
 * Returns null when absent so callers can treat "not installed" as a state
 * rather than an error.
 */
export function readBoundedFile(filePath: string, maxBytes: number): Buffer | null {
  let handle: number;
  try {
    handle = fs.openSync(filePath, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new AppStoreFsError('The file is unreadable.', 'unreadable');
  }
  try {
    const stat = fs.fstatSync(handle);
    if (!stat.isFile()) {
      throw new AppStoreFsError('The path is not a regular file.', 'not_regular_file');
    }
    if (stat.size > maxBytes) {
      throw new AppStoreFsError('The file exceeds its size limit.', 'file_too_large');
    }
    const buffer = Buffer.alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const chunk = fs.readSync(handle, buffer, read, stat.size - read, read);
      if (chunk <= 0) break;
      read += chunk;
    }
    if (read !== stat.size) {
      throw new AppStoreFsError('The file is unreadable.', 'unreadable');
    }
    return buffer;
  } finally {
    fs.closeSync(handle);
  }
}

/** Write JSON through a temp file + rename so a crash never leaves a torn state. */
export function atomicWriteJson(filePath: string, value: unknown, mode = 0o600): void {
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.${path.basename(filePath)}.${process.pid}.tmp`);
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  fs.writeFileSync(temporary, payload, { mode });
  fs.renameSync(temporary, filePath);
}

/** Parse a bounded JSON file, returning null when absent or malformed. */
export function readJsonFile<T>(filePath: string, maxBytes = 1024 * 1024): T | null {
  const bytes = readBoundedFile(filePath, maxBytes);
  if (!bytes) return null;
  try {
    return JSON.parse(bytes.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function sha256(bytes: Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/** Copy a verified artifact into its final tree without hard-linking it to the
 * transient download cache. APFS/btrfs clones share blocks until either side
 * changes; unsupported filesystems fall back to an exclusive full copy. */
export function cloneOrCopyFileExclusive(source: string, destination: string): void {
  if (process.platform === 'darwin') {
    if (fs.existsSync(destination)) {
      throw Object.assign(new Error(`EEXIST: file already exists, copyfile -> '${destination}'`), { code: 'EEXIST' });
    }
    const cloned = spawnSync('/bin/cp', ['-c', source, destination], { stdio: 'ignore', timeout: 120_000 });
    if (cloned.status === 0) return;
    fs.rmSync(destination, { force: true });
  }
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
}

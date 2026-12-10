// Owner-only filesystem primitives shared by every Cortex Builder module.
// Separate from store.ts so the migration can use them without importing the
// state it runs before.

import fs from 'fs';
import path from 'path';
import { ensurePrivateStateDirectory, writePrivateStateFile } from '../private-state';

export function ensurePrivateDir(dir: string): void {
  ensurePrivateStateDirectory(dir);
}

/** Removes generated output. `rmSync` retries ENOTEMPTY/EBUSY because Finder,
 *  Spotlight or a lingering tool can write into a directory while it is being
 *  deleted. A directory that still cannot be removed is reported, not thrown:
 *  leftover build output must never turn a finished release into a failure. */
export function removeGeneratedOutput(dest: string): string | null {
  try {
    fs.rmSync(dest, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    return null;
  } catch (error) {
    return `Could not remove ${path.basename(dest)}: ${String((error as Error)?.message || error).slice(0, 200)}`;
  }
}

export function readJsonFile<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Atomic 0600 write. Refuses to follow a symlink so a pre-planted link cannot
 *  redirect the GitHub token to a world-readable path. */
export function writePrivateJson(file: string, value: unknown): void {
  ensurePrivateDir(path.dirname(file));
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
    throw new Error(`${path.basename(file)} must not be a symbolic link`);
  }
  writePrivateStateFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

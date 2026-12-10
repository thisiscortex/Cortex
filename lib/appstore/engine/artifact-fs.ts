import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Filesystem primitives shared by the host's verified artifact consumers. */
export class ArtifactFsError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'ArtifactFsError';
  }
}

export function resolveInside(root: string, ...parts: string[]): string {
  const resolvedRoot = path.resolve(root);
  const candidate = path.resolve(resolvedRoot, ...parts);
  if (candidate === resolvedRoot || candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    return candidate;
  }
  throw new ArtifactFsError('An artifact path escaped its managed root.', 'path_escape');
}

export function ensureOwnerDirectory(directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new ArtifactFsError('An artifact directory is unsafe.', 'unsafe_directory');
  }
  if (process.platform !== 'win32') {
    try { fs.chmodSync(directory, 0o700); } catch { /* unsupported filesystem */ }
  }
}

export function isDirectoryEmpty(directory: string): boolean {
  try {
    return fs.readdirSync(directory).length === 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

export function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const descriptor = fs.openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const count = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (count === 0) break;
      hash.update(buffer.subarray(0, count));
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest('hex');
}

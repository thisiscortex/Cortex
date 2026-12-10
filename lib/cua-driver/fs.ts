import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Driver-owned managed-filesystem primitives, trimmed to its single-artifact
// install model (no durability-tree fsync or native-cleanup delete path).

const SAFE_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;

export class CuaDriverFsError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'CuaDriverFsError';
  }
}

export function assertSafeCuaDriverId(value: string, label: string): string {
  if (!SAFE_ID.test(value)) {
    throw new CuaDriverFsError(`Invalid ${label}.`, 'invalid_identifier');
  }
  return value;
}

export function assertAbsoluteCuaDriverRoot(root: string): string {
  if (!path.isAbsolute(root)) {
    throw new CuaDriverFsError('The cua-driver state root must be absolute.', 'unsafe_state_root');
  }
  const resolved = path.resolve(root);
  const filesystemRoot = path.parse(resolved).root;
  const protectedPaths = [path.resolve(os.homedir()), path.resolve(process.cwd()), path.resolve(os.tmpdir())];
  const forbidden = new Set([filesystemRoot, ...protectedPaths]);
  if (
    forbidden.has(resolved)
    || protectedPaths.some((protectedPath) => protectedPath.startsWith(`${resolved}${path.sep}`))
  ) {
    throw new CuaDriverFsError('The cua-driver state root is too broad.', 'unsafe_state_root');
  }
  return resolved;
}

export function resolveInside(root: string, ...parts: string[]): string {
  const resolvedRoot = path.resolve(root);
  const candidate = path.resolve(resolvedRoot, ...parts);
  if (candidate === resolvedRoot || candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    return candidate;
  }
  throw new CuaDriverFsError('A cua-driver path escaped its managed root.', 'path_escape');
}

export function ensureOwnerDirectory(directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new CuaDriverFsError('A cua-driver directory is unsafe.', 'unsafe_directory');
  }
  if (process.platform !== 'win32') {
    try { fs.chmodSync(directory, 0o700); } catch { /* best effort on unsupported filesystems */ }
  }
}

function assertExistingDirectoryNoLink(directory: string): void {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new CuaDriverFsError('A cua-driver managed directory is unsafe.', 'unsafe_directory');
  }
}

export function ensureManagedCuaDriverDirectory(root: string, directory: string): void {
  const resolvedRoot = assertAbsoluteCuaDriverRoot(root);
  const resolvedDirectory = path.resolve(directory);
  if (resolvedDirectory !== resolvedRoot && !resolvedDirectory.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new CuaDriverFsError('A cua-driver directory escaped managed state.', 'path_escape');
  }
  ensureOwnerDirectory(resolvedRoot);
  if (resolvedDirectory === resolvedRoot) return;
  let current = resolvedRoot;
  for (const segment of path.relative(resolvedRoot, resolvedDirectory).split(path.sep)) {
    current = path.join(current, segment);
    try {
      assertExistingDirectoryNoLink(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      fs.mkdirSync(current, { mode: 0o700 });
      assertExistingDirectoryNoLink(current);
    }
    if (process.platform !== 'win32') fs.chmodSync(current, 0o700);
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
    while (true) {
      const count = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (count === 0) break;
      hash.update(buffer.subarray(0, count));
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest('hex');
}

export interface CuaDriverBoundedFileEvidence {
  bytes: Buffer;
  sha256: string;
  size: number;
  device: number;
  inode: number;
  birthtimeMs: number;
}

function sameFileIdentity(left: fs.Stats, right: fs.Stats): boolean {
  return left.ino !== 0 || right.ino !== 0
    ? left.dev === right.dev && left.ino === right.ino
    : left.birthtimeMs === right.birthtimeMs;
}

function sameOpenedFile(left: fs.Stats, right: fs.Stats): boolean {
  return sameFileIdentity(left, right)
    && left.size === right.size
    && left.mtimeMs === right.mtimeMs
    && left.ctimeMs === right.ctimeMs;
}

export function readBoundedRegularFile(
  filePath: string,
  maximumBytes: number,
): CuaDriverBoundedFileEvidence {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1) {
    throw new CuaDriverFsError('The cua-driver file size limit is invalid.', 'invalid_file_limit');
  }
  let descriptor: number | undefined;
  try {
    const before = fs.lstatSync(filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size > maximumBytes) {
      throw new CuaDriverFsError('A cua-driver file is not a bounded regular file.', 'unsafe_bounded_file');
    }
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const openedBefore = fs.fstatSync(descriptor);
    if (
      !openedBefore.isFile()
      || openedBefore.size > maximumBytes
      || !sameOpenedFile(before, openedBefore)
    ) {
      throw new CuaDriverFsError('A cua-driver file changed before it could be read.', 'bounded_file_changed');
    }
    const bytes = fs.readFileSync(descriptor);
    const openedAfter = fs.fstatSync(descriptor);
    const after = fs.lstatSync(filePath);
    if (
      bytes.length !== openedBefore.size
      || openedAfter.size !== openedBefore.size
      || after.isSymbolicLink()
      || !after.isFile()
      || !sameOpenedFile(openedBefore, openedAfter)
      || !sameOpenedFile(openedAfter, after)
    ) {
      throw new CuaDriverFsError('A cua-driver file changed while it was being read.', 'bounded_file_changed');
    }
    return {
      bytes,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
      device: openedAfter.dev,
      inode: openedAfter.ino,
      birthtimeMs: openedAfter.birthtimeMs,
    };
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

export function fsyncCuaDriverDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(directory, 'r');
    fs.fsyncSync(descriptor);
  } catch {
    // Some filesystems do not allow directory fsync.
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

export function atomicWriteFile(
  filePath: string,
  contents: string | Buffer,
  mode = 0o600,
): void {
  const directory = path.dirname(filePath);
  ensureOwnerDirectory(directory);
  const temporary = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`,
  );
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(temporary, 'wx', mode);
    fs.writeFileSync(descriptor, contents);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, filePath);
    if (process.platform !== 'win32') {
      try { fs.chmodSync(filePath, mode); } catch { /* best effort */ }
    }
    fsyncCuaDriverDirectory(directory);
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw error;
  }
}

export function atomicWriteJson(filePath: string, value: unknown, mode = 0o600): void {
  atomicWriteFile(filePath, `${JSON.stringify(value, null, 2)}\n`, mode);
}

export function readJsonFile<T>(filePath: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

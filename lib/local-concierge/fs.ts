import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class ManagedStateFsError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'ManagedStateFsError';
  }
}

export function assertAbsoluteManagedRoot(root: string): string {
  if (!path.isAbsolute(root)) throw new ManagedStateFsError('The state root must be absolute.', 'unsafe_state_root');
  const resolved = path.resolve(root);
  const forbidden = new Set([path.parse(resolved).root, path.resolve(os.homedir()), path.resolve(process.cwd()), path.resolve(os.tmpdir())]);
  const protectedPaths = [path.resolve(os.homedir()), path.resolve(process.cwd()), path.resolve(os.tmpdir())];
  if (forbidden.has(resolved) || protectedPaths.some((protectedPath) => protectedPath.startsWith(`${resolved}${path.sep}`))) {
    throw new ManagedStateFsError('The state root is too broad.', 'unsafe_state_root');
  }
  return resolved;
}

export function resolveInside(root: string, ...parts: string[]): string {
  const resolvedRoot = path.resolve(root);
  const candidate = path.resolve(resolvedRoot, ...parts);
  if (candidate === resolvedRoot || candidate.startsWith(`${resolvedRoot}${path.sep}`)) return candidate;
  throw new ManagedStateFsError('A path escaped its managed root.', 'path_escape');
}

function ensureOwnerDirectory(directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new ManagedStateFsError('A managed directory is unsafe.', 'unsafe_directory');
  }
  if (process.platform !== 'win32') {
    try { fs.chmodSync(directory, 0o700); } catch { /* best effort */ }
  }
}

function assertDirectoryNoLink(directory: string): void {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new ManagedStateFsError('A managed directory is unsafe.', 'unsafe_directory');
  }
}

export function ensureManagedDirectory(root: string, directory: string): void {
  const resolvedRoot = assertAbsoluteManagedRoot(root);
  const resolvedDirectory = path.resolve(directory);
  if (resolvedDirectory !== resolvedRoot && !resolvedDirectory.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new ManagedStateFsError('A directory escaped managed state.', 'path_escape');
  }
  ensureOwnerDirectory(resolvedRoot);
  if (resolvedDirectory === resolvedRoot) return;
  let current = resolvedRoot;
  for (const segment of path.relative(resolvedRoot, resolvedDirectory).split(path.sep)) {
    current = path.join(current, segment);
    try { assertDirectoryNoLink(current); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      fs.mkdirSync(current, { mode: 0o700 });
      assertDirectoryNoLink(current);
    }
    if (process.platform !== 'win32') fs.chmodSync(current, 0o700);
  }
}

export function assertManagedPath(root: string, target: string): string {
  const resolvedRoot = assertAbsoluteManagedRoot(root);
  const resolvedTarget = path.resolve(target);
  if (resolvedTarget === resolvedRoot || !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new ManagedStateFsError('A path escaped managed state.', 'path_escape');
  }
  assertDirectoryNoLink(resolvedRoot);
  let current = resolvedRoot;
  const parts = path.relative(resolvedRoot, resolvedTarget).split(path.sep);
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(current); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return resolvedTarget;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new ManagedStateFsError('A managed path contains a symlink.', 'unsafe_managed_path');
    if (index < parts.length - 1 && !stat.isDirectory()) {
      throw new ManagedStateFsError('A managed path has an invalid parent.', 'unsafe_managed_path');
    }
  }
  return resolvedTarget;
}

function sameFile(left: fs.Stats, right: fs.Stats): boolean {
  const identity = left.ino !== 0 || right.ino !== 0
    ? left.dev === right.dev && left.ino === right.ino
    : left.birthtimeMs === right.birthtimeMs;
  return identity && left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

export interface BoundedFileEvidence {
  bytes: Buffer;
  sha256: string;
  size: number;
  device: number;
  inode: number;
  birthtimeMs: number;
}

export function readBoundedRegularFile(filePath: string, maximumBytes: number): BoundedFileEvidence {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1) {
    throw new ManagedStateFsError('The file size limit is invalid.', 'invalid_file_limit');
  }
  let descriptor: number | undefined;
  try {
    const before = fs.lstatSync(filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size > maximumBytes) {
      throw new ManagedStateFsError('A file is not a bounded regular file.', 'unsafe_bounded_file');
    }
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const openedBefore = fs.fstatSync(descriptor);
    if (!openedBefore.isFile() || openedBefore.size > maximumBytes || !sameFile(before, openedBefore)) {
      throw new ManagedStateFsError('A file changed before it could be read.', 'bounded_file_changed');
    }
    const bytes = fs.readFileSync(descriptor);
    const openedAfter = fs.fstatSync(descriptor);
    const after = fs.lstatSync(filePath);
    if (bytes.length !== openedBefore.size || after.isSymbolicLink() || !after.isFile()
      || !sameFile(openedBefore, openedAfter) || !sameFile(openedAfter, after)) {
      throw new ManagedStateFsError('A file changed while it was read.', 'bounded_file_changed');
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

export function fsyncDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(directory, 'r');
    fs.fsyncSync(descriptor);
  } catch { /* durability optimization on filesystems that allow it */ }
  finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
}

function atomicWriteFile(filePath: string, contents: string | Buffer, mode: number): void {
  const directory = path.dirname(filePath);
  ensureOwnerDirectory(directory);
  const temporary = path.join(directory, `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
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
    fsyncDirectory(directory);
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw error;
  }
}

export function atomicWriteJson(filePath: string, value: unknown, mode = 0o600): void {
  atomicWriteFile(filePath, `${JSON.stringify(value, null, 2)}\n`, mode);
}

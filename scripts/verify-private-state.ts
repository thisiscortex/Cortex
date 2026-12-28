import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  assertPrivateState,
  ensurePrivateStateDirectory,
  writePrivateStateFile,
  writePrivateStateFileInSharedDirectory,
} from '../lib/private-state';

const require = createRequire(import.meta.url);
const {
  assertPrivateState: assertElectronPrivateState,
  ensurePrivateDir: ensureElectronPrivateDir,
  writePrivateFile,
  writePrivateFileInSharedDir,
} = require('../electron/private-state.js') as {
  assertPrivateState(target: string, kind: 'directory' | 'file' | 'executable'): void;
  ensurePrivateDir(directory: string): void;
  writePrivateFile(file: string, data: string, options?: { encoding?: BufferEncoding }): void;
  writePrivateFileInSharedDir(file: string, data: string, options?: { encoding?: BufferEncoding }): void;
};

type PrivateWriter = (file: string, data: string) => void;

function windowsIdentity(): { sid: string } {
  const sidResult = spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
  });
  assert.equal(sidResult.status, 0, `Could not resolve the current Windows SID: ${sidResult.error?.message || sidResult.stderr || sidResult.stdout}`);
  const sid = sidResult.stdout.match(/S-1-(?:\d+-)+\d+/i)?.[0];
  assert.ok(sid, 'Could not parse the current Windows SID.');
  return { sid: sid.toUpperCase() };
}

function savedWindowsDacl(output: string, target: string): string {
  const match = output.match(/(?:^|[\r\n\t ])(D:[A-Z]*(?:\([^\r\n)]*\))*)(?=\r?\n|$)/im);
  assert.ok(match, `Could not parse Windows SDDL for ${target}: ${output}`);
  return match[1];
}

function assertExactWindowsPrivateAcl(target: string, kind: 'directory' | 'file' | 'executable'): void {
  if (process.platform !== 'win32') return;
  const dump = path.join(os.tmpdir(), `cortex-private-state-verify-${process.pid}-${randomUUID()}.txt`);
  const result = spawnSync('icacls.exe', [target, '/save', dump, '/c', '/q'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 3_000,
  });
  let output = '';
  try {
    assert.equal(result.status, 0, `Could not read exact Windows ACL for ${target}: ${result.error?.message || result.stderr || result.stdout}`);
    output = fs.readFileSync(dump, 'utf16le');
  } finally {
    fs.rmSync(dump, { force: true });
  }
  const dacl = savedWindowsDacl(output, target);
  assert.match(dacl, /^D:[^()]*(?:P)[^()]*/i, `Windows DACL for ${target} must be protected: ${dacl}`);
  const aces = [...dacl.matchAll(/\(([^)]*)\)/g)].map((match) => {
    const [type = '', flags = '', rights = '', , , rawTrustee = ''] = match[1].split(';');
    let trustee = rawTrustee.toUpperCase() === 'SY' ? 'S-1-5-18' : rawTrustee.toUpperCase();
    // SDDL writes the built-in Administrator (RID 500) as `LA`.
    if (trustee === 'LA' && windowsIdentity().sid.endsWith('-500')) trustee = windowsIdentity().sid;
    return { type: type.toUpperCase(), flags: flags.toUpperCase(), rights: rights.toUpperCase(), trustee };
  });
  assert.equal(aces.length, 2, `Windows ACL for ${target} must contain exactly current-user and SYSTEM ACEs: ${result.stdout}`);
  const identity = windowsIdentity();
  assert.equal(aces.some((ace) => ace.trustee === identity.sid), true, `Windows ACL for ${target} is missing the current user: ${dacl}`);
  assert.equal(aces.some((ace) => ace.trustee === 'S-1-5-18'), true, `Windows ACL for ${target} is missing SYSTEM: ${dacl}`);
  for (const ace of aces) {
    const system = ace.trustee === 'S-1-5-18';
    const expectedFlags = kind === 'directory' && !system ? ['CI', 'OI'] : [];
    assert.equal(ace.type, 'A', `Windows ACL for ${target} contains a non-allow ACE: ${dacl}`);
    assert.equal(ace.rights, 'FA', `Windows ACL for ${target} is not full-control only: ${dacl}`);
    assert.deepEqual(ace.flags.match(/.{2}/g)?.sort() || [], expectedFlags, `Windows ACL for ${target} has unexpected flags: ${dacl}`);
  }
}

function temporaryFiles(file: string): string[] {
  const parent = path.dirname(file);
  const prefix = `${path.basename(file)}.`;
  return fs.readdirSync(parent).filter((entry) => entry.startsWith(prefix) && entry.endsWith('.tmp'));
}

function assertAtomicFailure(file: string, oldBytes: string): void {
  assert.equal(fs.readFileSync(file, 'utf8'), oldBytes, 'a failed private-state write changed canonical bytes');
  assert.deepEqual(temporaryFiles(file), [], 'a failed private-state write left a temporary file');
}

function verifyAtomicWriter(root: string, label: string, writer: PrivateWriter): void {
  const originalSpawnSync = childProcess.spawnSync;
  const originalWriteFileSync = fs.writeFileSync;
  const originalFsyncSync = fs.fsyncSync;
  const originalCloseSync = fs.closeSync;
  const originalRenameSync = fs.renameSync;
  const originalRmSync = fs.rmSync;
  const oldBytes = `${label}:old\n`;
  const newBytes = `${label}:new\n`;

  const fixture = (phase: string) => {
    const parent = path.join(root, `${label}-${phase}`);
    fs.mkdirSync(parent);
    const file = path.join(parent, 'state.json');
    fs.writeFileSync(file, oldBytes);
    return { parent, file };
  };

  if (process.platform === 'win32') {
    const { parent, file } = fixture('parent-acl-failure');
    childProcess.spawnSync = ((command: string, args: readonly string[], options: Parameters<typeof childProcess.spawnSync>[2]) => {
      if (String(command).toLowerCase() === 'icacls.exe' && args[0] === parent && args.includes('/inheritance:r')) {
        return { error: Object.assign(new Error('injected parent ACL failure'), { code: 'ETIMEDOUT' }), status: null } as unknown as ReturnType<typeof childProcess.spawnSync>;
      }
      return originalSpawnSync(command, args, options as never) as ReturnType<typeof childProcess.spawnSync>;
    }) as typeof childProcess.spawnSync;
    try {
      assert.throws(() => writer(file, newBytes), /injected parent ACL failure/);
      assertAtomicFailure(file, oldBytes);
    } finally {
      childProcess.spawnSync = originalSpawnSync;
    }

    const tempFailure = fixture('temp-acl-failure');
    childProcess.spawnSync = ((command: string, args: readonly string[], options: Parameters<typeof childProcess.spawnSync>[2]) => {
      if (String(command).toLowerCase() === 'icacls.exe' && args[0]?.startsWith(`${tempFailure.file}.`) && args.includes('/inheritance:r')) {
        assert.equal(fs.statSync(args[0]).size, 0, 'the temp must be empty while its ACL is secured');
        return { error: Object.assign(new Error('injected temp ACL failure'), { code: 'ETIMEDOUT' }), status: null } as unknown as ReturnType<typeof childProcess.spawnSync>;
      }
      return originalSpawnSync(command, args, options as never) as ReturnType<typeof childProcess.spawnSync>;
    }) as typeof childProcess.spawnSync;
    try {
      assert.throws(() => writer(tempFailure.file, newBytes), /injected temp ACL failure/);
      assertAtomicFailure(tempFailure.file, oldBytes);
    } finally {
      childProcess.spawnSync = originalSpawnSync;
    }
  }

  const writeFailure = fixture('write-failure');
  fs.writeFileSync = ((target: fs.PathOrFileDescriptor, data: string | NodeJS.ArrayBufferView, options?: unknown) => {
    if (typeof target === 'number') throw new Error('injected write failure');
    return originalWriteFileSync(target, data, options as never);
  }) as typeof fs.writeFileSync;
  try {
    assert.throws(() => writer(writeFailure.file, newBytes), /injected write failure/);
    assertAtomicFailure(writeFailure.file, oldBytes);
  } finally {
    fs.writeFileSync = originalWriteFileSync;
  }

  const fsyncFailure = fixture('fsync-failure');
  fs.fsyncSync = ((fd: number) => {
    throw new Error(`injected fsync failure for ${fd}`);
  }) as typeof fs.fsyncSync;
  try {
    assert.throws(() => writer(fsyncFailure.file, newBytes), /injected fsync failure/);
    assertAtomicFailure(fsyncFailure.file, oldBytes);
  } finally {
    fs.fsyncSync = originalFsyncSync;
  }

  const closeFailure = fixture('close-failure');
  let injectedClose = false;
  fs.closeSync = ((fd: number) => {
    if (!injectedClose) {
      injectedClose = true;
      throw new Error('injected close failure');
    }
    return originalCloseSync(fd);
  }) as typeof fs.closeSync;
  try {
    assert.throws(() => writer(closeFailure.file, newBytes), /injected close failure/);
    assertAtomicFailure(closeFailure.file, oldBytes);
  } finally {
    fs.closeSync = originalCloseSync;
  }

  const renameFailure = fixture('rename-failure');
  fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    if (String(newPath) === renameFailure.file) throw new Error('injected rename failure');
    return originalRenameSync(oldPath, newPath);
  }) as typeof fs.renameSync;
  try {
    assert.throws(() => writer(renameFailure.file, newBytes), /injected rename failure/);
    assertAtomicFailure(renameFailure.file, oldBytes);
  } finally {
    fs.renameSync = originalRenameSync;
  }

  const cleanupFailure = fixture('pre-commit-cleanup-failure');
  let cleanupAttempted = false;
  fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    if (String(newPath) === cleanupFailure.file) throw new Error('injected primary rename failure');
    return originalRenameSync(oldPath, newPath);
  }) as typeof fs.renameSync;
  fs.rmSync = ((target: fs.PathLike, options?: fs.RmDirOptions & { force?: boolean }) => {
    if (String(target).startsWith(`${cleanupFailure.file}.`) && String(target).endsWith('.tmp')) {
      cleanupAttempted = true;
      throw new Error('injected cleanup failure');
    }
    return originalRmSync(target, options as never);
  }) as typeof fs.rmSync;
  try {
    assert.throws(() => writer(cleanupFailure.file, newBytes), /injected primary rename failure/,
      'pre-commit cleanup must not mask the primary write failure');
    assert.equal(fs.readFileSync(cleanupFailure.file, 'utf8'), oldBytes, 'cleanup failure changed canonical bytes');
    assert.equal(cleanupAttempted, true, 'the pre-commit cleanup failure was not injected');
  } finally {
    fs.renameSync = originalRenameSync;
    fs.rmSync = originalRmSync;
    for (const entry of temporaryFiles(cleanupFailure.file)) {
      originalRmSync(path.join(path.dirname(cleanupFailure.file), entry), { force: true });
    }
  }

  const postCommitCleanup = fixture('post-commit-cleanup-failure');
  let postCommit = false;
  let postCommitCleanupAttempts = 0;
  fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    const result = originalRenameSync(oldPath, newPath);
    if (String(newPath) === postCommitCleanup.file) postCommit = true;
    return result;
  }) as typeof fs.renameSync;
  fs.rmSync = ((target: fs.PathLike, options?: fs.RmDirOptions & { force?: boolean }) => {
    if (postCommit && String(target).startsWith(`${postCommitCleanup.file}.`) && String(target).endsWith('.tmp')) {
      postCommitCleanupAttempts += 1;
      throw new Error('injected post-commit cleanup failure');
    }
    return originalRmSync(target, options as never);
  }) as typeof fs.rmSync;
  try {
    writer(postCommitCleanup.file, newBytes);
    assert.equal(fs.readFileSync(postCommitCleanup.file, 'utf8'), newBytes,
      'a committed write did not publish the new canonical bytes');
    assert.equal(postCommitCleanupAttempts, 0, 'the writer ran fallible temp cleanup after commit');
    assert.deepEqual(temporaryFiles(postCommitCleanup.file), [], 'a committed write left a temporary file');
  } finally {
    fs.renameSync = originalRenameSync;
    fs.rmSync = originalRmSync;
  }

  const success = fixture('success');
  if (process.platform === 'win32') {
    const grantExtra = originalSpawnSync('icacls.exe', [success.parent, '/grant:r', '*S-1-5-32-544:F', '/q'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    });
    assert.equal(grantExtra.status, 0, `Could not prepare the explicit-extra-ACE fixture: ${grantExtra.error?.message || grantExtra.stderr || grantExtra.stdout}`);
  }
  let renamed = false;
  let parentAclRepairs = 0;
  if (process.platform === 'win32') {
    childProcess.spawnSync = ((command: string, args: readonly string[], options: Parameters<typeof childProcess.spawnSync>[2]) => {
      if (String(command).toLowerCase() === 'icacls.exe') {
        assert.equal(renamed, false, 'no ACL command may run after the canonical rename');
        if (args[0] === success.parent && args.includes('/inheritance:r')) parentAclRepairs += 1;
        if (args[0]?.startsWith(`${success.file}.`)) {
          assert.equal(fs.statSync(args[0]).size, 0, 'the temp must stay empty through ACL repair and verification');
        }
      }
      return originalSpawnSync(command, args, options as never) as ReturnType<typeof childProcess.spawnSync>;
    }) as typeof childProcess.spawnSync;
  }
  fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
    const result = originalRenameSync(oldPath, newPath);
    if (String(newPath) === success.file) renamed = true;
    return result;
  }) as typeof fs.renameSync;
  try {
    writer(success.file, newBytes);
    assert.equal(fs.readFileSync(success.file, 'utf8'), newBytes);
    assert.deepEqual(temporaryFiles(success.file), []);
    if (process.platform === 'win32') {
      assertExactWindowsPrivateAcl(success.parent, 'directory');
      assertExactWindowsPrivateAcl(success.file, 'file');
      assert.equal(parentAclRepairs, 1, 'the parent ACL must be secured once before it is cached');
      renamed = false;
      writer(success.file, `${label}:newer\n`);
      assertExactWindowsPrivateAcl(success.file, 'file');
      assert.equal(parentAclRepairs, 1, 'a verified parent ACL should be cached for the process');
    }
  } finally {
    childProcess.spawnSync = originalSpawnSync;
    fs.renameSync = originalRenameSync;
    fs.rmSync = originalRmSync;
  }
}

function verifyPathQualifiedSavedAcl(secret: string): void {
  if (process.platform !== 'win32') return;
  const { sid } = windowsIdentity();
  const fixture = `C:\\Users\\fixture user\\private-state.json D:PAI(A;;FA;;;SY)(A;;FA;;;${sid})\r\n`;
  const expected = `D:PAI(A;;FA;;;SY)(A;;FA;;;${sid})`;
  assert.equal(savedWindowsDacl(fixture, 'path-qualified fixture'), expected,
    'the verifier must extract a DACL that follows a saved-record path prefix');

  const originalReadFileSync = fs.readFileSync;
  fs.readFileSync = ((target: fs.PathOrFileDescriptor, options?: unknown) => {
    if (typeof target !== 'number' && path.basename(String(target)).startsWith('cortex-private-acl-')) return fixture;
    return originalReadFileSync(target, options as never);
  }) as typeof fs.readFileSync;
  try {
    assertPrivateState(secret, 'file');
    assertElectronPrivateState(secret, 'file');
  } finally {
    fs.readFileSync = originalReadFileSync;
  }
}

function sharedParentMetadata(directory: string): string {
  if (process.platform !== 'win32') return String(fs.statSync(directory).mode & 0o777);
  const result = spawnSync('icacls.exe', [directory], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.status, 0, `Could not inspect shared parent ACL: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout.replace(/\r\n/g, '\n').trim();
}

function verifyDirectoryCacheRevalidation(
  root: string,
  label: string,
  ensure: (directory: string) => void,
  assertPrivate: (target: string, kind: 'directory') => void,
): void {
  const directory = path.join(root, `${label}-cache`);
  ensure(directory);
  assertPrivate(directory, 'directory');
  if (process.platform !== 'win32') return;

  const tamper = spawnSync('icacls.exe', [directory, '/grant:r', '*S-1-5-32-544:F', '/q'], {
    encoding: 'utf8', windowsHide: true, timeout: 3_000,
  });
  assert.equal(tamper.status, 0, `Could not tamper cached ACL fixture: ${tamper.error?.message || tamper.stderr || tamper.stdout}`);
  ensure(directory);
  assertExactWindowsPrivateAcl(directory, 'directory');

  const replaced = `${directory}-replaced`;
  fs.renameSync(directory, replaced);
  fs.mkdirSync(directory);
  ensure(directory);
  assertExactWindowsPrivateAcl(directory, 'directory');
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-private-state-'));
try {
  verifyDirectoryCacheRevalidation(root, 'library', ensurePrivateStateDirectory, (target, kind) => assertPrivateState(target, kind));
  verifyDirectoryCacheRevalidation(root, 'electron', ensureElectronPrivateDir, (target, kind) => assertElectronPrivateState(target, kind));

  const directory = path.join(root, 'private');
  ensurePrivateStateDirectory(directory);
  assertPrivateState(directory, 'directory');
  assertExactWindowsPrivateAcl(directory, 'directory');

  const secret = path.join(directory, 'secret.json');
  writePrivateStateFile(secret, '{"token":"test-only"}\n');
  assertPrivateState(secret, 'file');
  assertExactWindowsPrivateAcl(secret, 'file');
  assert.equal(fs.readFileSync(secret, 'utf8'), '{"token":"test-only"}\n');
  verifyPathQualifiedSavedAcl(secret);

  const executable = path.join(directory, process.platform === 'win32' ? 'askpass.cmd' : 'askpass');
  writePrivateStateFile(executable, process.platform === 'win32' ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n', 'executable');
  assertPrivateState(executable, 'executable');
  assertExactWindowsPrivateAcl(executable, 'executable');

  verifyAtomicWriter(root, 'library', (file, data) => writePrivateStateFile(file, data));
  verifyAtomicWriter(root, 'electron', (file, data) => writePrivateFile(file, data, { encoding: 'utf8' }));

  const symlink = path.join(directory, 'linked-secret');
  try {
    fs.symlinkSync(secret, symlink);
    assert.throws(() => writePrivateStateFile(symlink, 'replacement'), /symbolic link/);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES')) throw error;
  }

  const sharedParent = path.join(root, 'shared-parent');
  fs.mkdirSync(sharedParent);
  if (process.platform !== 'win32') fs.chmodSync(sharedParent, 0o755);
  const sharedParentBefore = sharedParentMetadata(sharedParent);
  const sharedFile = path.join(sharedParent, 'monitor-snapshot.json');
  writePrivateFileInSharedDir(sharedFile, '{"configured":false}\n', { encoding: 'utf8' });
  assert.equal(sharedParentMetadata(sharedParent), sharedParentBefore, 'File-only private writes must not change an existing shared parent mode or ACL.');
  assertElectronPrivateState(sharedFile, 'file');
  const sharedLibraryFile = path.join(sharedParent, 'project-pins.json');
  writePrivateStateFileInSharedDirectory(sharedLibraryFile, '{"schemaVersion":1,"pins":[]}\n');
  assert.equal(sharedParentMetadata(sharedParent), sharedParentBefore, 'TypeScript shared-root writes must not change an existing parent mode or ACL.');
  assertPrivateState(sharedLibraryFile, 'file');

  const linkedSharedFile = path.join(sharedParent, 'linked-monitor-snapshot.json');
  try {
    fs.symlinkSync(secret, linkedSharedFile);
    assert.throws(() => writePrivateFileInSharedDir(linkedSharedFile, 'replacement'), /symbolic link/);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES')) throw error;
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 75 });
}

console.log(`Private-state ${process.platform === 'win32' ? 'ACL' : 'mode'} verification passed.`);

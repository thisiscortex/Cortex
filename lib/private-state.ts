import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import childProcess from 'node:child_process';
import { randomUUID } from 'node:crypto';

export type PrivateStateKind = 'directory' | 'file' | 'executable';

let cachedWindowsUserSid: string | null = null;
const securedPrivateDirectories = new Set<string>();
const WINDOWS_IDENTITY_TIMEOUT_MS = 3_000;
const WINDOWS_ACL_TIMEOUT_MS = 3_000;

function windowsUserSid(): string {
  if (cachedWindowsUserSid) return cachedWindowsUserSid;
  const result = childProcess.spawnSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: WINDOWS_IDENTITY_TIMEOUT_MS,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Could not resolve the current Windows user SID: ${result.error?.message || result.stderr || `exit ${result.status}`}`);
  }
  const sid = result.stdout.match(/S-1-(?:\d+-)+\d+/i)?.[0];
  if (!sid) throw new Error('Could not parse the current Windows user SID.');
  cachedWindowsUserSid = sid;
  return sid;
}

function runIcacls(args: string[], purpose: string): string {
  const result = childProcess.spawnSync('icacls.exe', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: WINDOWS_ACL_TIMEOUT_MS,
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Could not ${purpose}: ${result.error?.message || result.stderr || result.stdout || `exit ${result.status}`}`);
  }
  return result.stdout;
}

type WindowsAclEntry = {
  type: string;
  flags: string;
  rights: string;
  trustee: string;
};

type WindowsAcl = { entries: WindowsAclEntry[]; output: string; protectedDacl: boolean };

const SDDL_TRUSTEE_SIDS: Readonly<Record<string, string>> = {
  SY: 'S-1-5-18',
  BA: 'S-1-5-32-544',
  BU: 'S-1-5-32-545',
  WD: 'S-1-1-0',
  AU: 'S-1-5-11',
};

function normalizedSddlTrustee(trustee: string): string {
  const normalized = trustee.trim().toUpperCase();
  // SDDL writes the built-in Administrator (RID 500) as `LA`, so that account
  // never sees its own SID in a saved DACL.
  if (normalized === 'LA') {
    const sid = windowsUserSid().toUpperCase();
    if (/^S-1-5-21-(\d+-){3}500$/.test(sid)) return sid;
  }
  return SDDL_TRUSTEE_SIDS[normalized] || normalized;
}

function savedWindowsDacl(output: string, targetPath: string): string {
  // `icacls /save` writes a path-qualified record. Depending on the Windows
  // build and target spelling, the DACL may follow the path on the same line or
  // on the next line. Match the SDDL token itself instead of assuming `D:` is
  // at column zero; the post-colon shape excludes a drive prefix such as D:\\.
  const match = output.match(/(?:^|[\r\n\t ])(D:[A-Z]*(?:\([^\r\n)]*\))*)(?=\r?\n|$)/im);
  if (!match) throw new Error(`Could not parse the Windows SDDL for ${targetPath}: ${output.trim()}`);
  return match[1];
}

function windowsAclEntries(targetPath: string): WindowsAcl {
  const dump = path.join(os.tmpdir(), `cortex-private-acl-${process.pid}-${randomUUID()}.txt`);
  let output = '';
  try {
    runIcacls([targetPath, '/save', dump, '/c', '/q'], `inspect private Windows state ${targetPath}`);
    output = fs.readFileSync(dump, 'utf16le');
  } finally {
    try { fs.rmSync(dump, { force: true }); } catch { /* ACL diagnostics contain no private bytes. */ }
  }
  const dacl = savedWindowsDacl(output, targetPath);
  const header = dacl.slice(2, dacl.indexOf('(') < 0 ? undefined : dacl.indexOf('('));
  const entries = [...dacl.matchAll(/\(([^)]*)\)/g)].map((match) => {
    const [type = '', flags = '', rights = '', , , trustee = ''] = match[1].split(';');
    return {
      type: type.toUpperCase(),
      flags: flags.toUpperCase(),
      rights: rights.toUpperCase(),
      trustee: normalizedSddlTrustee(trustee),
    };
  });
  return { entries, output: dacl, protectedDacl: header.toUpperCase().includes('P') };
}

function windowsTrusteeArgument(trustee: string): string {
  const sid = normalizedSddlTrustee(trustee);
  return /^S-1-(?:\d+-)+\d+$/i.test(sid) ? `*${sid}` : sid;
}

function privateWindowsAclError(targetPath: string, kind: PrivateStateKind, acl: WindowsAcl): Error | null {
  const sid = windowsUserSid().toUpperCase();
  const userEntries = acl.entries.filter((entry) => entry.trustee === sid);
  const systemEntries = acl.entries.filter((entry) => entry.trustee === 'S-1-5-18');
  if (!acl.protectedDacl || acl.entries.some((entry) => entry.flags.includes('ID'))) {
    return new Error(`${targetPath} still inherits a Windows ACL: ${acl.output}`);
  }
  if (acl.entries.length !== 2 || userEntries.length !== 1 || systemEntries.length !== 1) {
    return new Error(`${targetPath} must grant access only to the current user and SYSTEM: ${acl.output}`);
  }
  const userFlags = userEntries[0].flags;
  const expectedUserFlags = kind === 'directory' ? 'CIOI' : '';
  const exactUser = userEntries[0].type === 'A' && userEntries[0].rights === 'FA'
    && [...userFlags.match(/.{2}/g) || []].sort().join('') === [...expectedUserFlags.match(/.{2}/g) || []].sort().join('');
  const exactSystem = systemEntries[0].type === 'A' && systemEntries[0].rights === 'FA' && systemEntries[0].flags === '';
  return exactUser && exactSystem ? null : new Error(`${targetPath} has unexpected private Windows rights: ${acl.output}`);
}

function repairUnexpectedWindowsAcl(targetPath: string, kind: PrivateStateKind, acl: WindowsAcl): void {
  const sid = windowsUserSid().toUpperCase();
  const allowed = new Set([sid, 'S-1-5-18']);
  const unexpected = [...new Set(acl.entries.filter((entry) => !allowed.has(entry.trustee)).map((entry) => entry.trustee))];
  if (unexpected.length > 0) {
    runIcacls(
      [targetPath, '/remove', ...unexpected.map(windowsTrusteeArgument), '/c', '/q'],
      `remove unexpected Windows trustees from ${targetPath}`,
    );
  }
  runIcacls(
    [targetPath, '/remove:d', `*${sid}`, '/c', '/q'],
    `remove unexpected Windows deny rules from ${targetPath}`,
  );
  // `/grant:r` leaves an explicit SYSTEM entry with other inheritance flags in
  // place, so drop every SYSTEM entry before granting the exact one.
  runIcacls(
    [targetPath, '/remove', '*S-1-5-18', '/c', '/q'],
    `reset the Windows SYSTEM entries on ${targetPath}`,
  );
  const grant = kind === 'directory' ? '(OI)(CI)F' : 'F';
  runIcacls(
    [targetPath, '/grant:r', `*${sid}:${grant}`, '*S-1-5-18:F', '/c', '/q'],
    `restore exact private Windows grants on ${targetPath}`,
  );
}

export function securePrivateState(targetPath: string, kind: PrivateStateKind): void {
  const stat = fs.lstatSync(targetPath);
  if (stat.isSymbolicLink()) throw new Error(`${path.basename(targetPath)} must not be a symbolic link`);
  if (kind === 'directory' ? !stat.isDirectory() : !stat.isFile()) {
    throw new Error(`${targetPath} is not the expected ${kind}`);
  }

  if (process.platform !== 'win32') {
    fs.chmodSync(targetPath, kind === 'directory' || kind === 'executable' ? 0o700 : 0o600);
    return;
  }

  const sid = windowsUserSid();
  const grant = kind === 'directory' ? '(OI)(CI)F' : 'F';
  runIcacls(
    [targetPath, '/inheritance:r', '/grant:r', `*${sid}:${grant}`, '*S-1-5-18:F', '/c', '/q'],
    `secure private Windows state ${targetPath}`,
  );
  let acl = windowsAclEntries(targetPath);
  if (privateWindowsAclError(targetPath, kind, acl)) {
    repairUnexpectedWindowsAcl(targetPath, kind, acl);
    acl = windowsAclEntries(targetPath);
  }
  const error = privateWindowsAclError(targetPath, kind, acl);
  if (error) throw error;
}

export function ensurePrivateStateDirectory(directory: string): void {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink()) throw new Error(`${path.basename(directory)} must not be a symbolic link`);
  if (!stat.isDirectory()) throw new Error(`${directory} is not the expected directory`);
  const cacheKey = path.resolve(directory);
  if (process.platform === 'win32' && securedPrivateDirectories.has(cacheKey)) {
    try {
      assertPrivateState(directory, 'directory');
      return;
    } catch {
      securedPrivateDirectories.delete(cacheKey);
    }
  }
  securePrivateState(directory, 'directory');
  if (process.platform === 'win32') securedPrivateDirectories.add(cacheKey);
}

function lstatIfExists(targetPath: string): fs.Stats | null {
  try {
    return fs.lstatSync(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function ensureSharedPrivateFileParent(directory: string): void {
  const entry = lstatIfExists(directory);
  if (!entry) {
    ensurePrivateStateDirectory(directory);
    return;
  }
  if (!fs.statSync(directory).isDirectory()) throw new Error(`${directory} is not a directory`);
}

function writePrivateStateFileInParent(
  filePath: string,
  data: string | Buffer,
  kind: Exclude<PrivateStateKind, 'directory'>,
): void {
  if (lstatIfExists(filePath)?.isSymbolicLink()) {
    throw new Error(`${path.basename(filePath)} must not be a symbolic link`);
  }
  const temp = `${filePath}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  let handle: number | null = null;
  let primaryError: unknown = null;
  let committed = false;
  try {
    handle = fs.openSync(temp, 'wx', kind === 'executable' ? 0o700 : 0o600);
    securePrivateState(temp, kind);
    fs.writeFileSync(handle, data);
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = null;
    fs.renameSync(temp, filePath);
    committed = true;
  } catch (error) {
    primaryError = error;
  } finally {
    if (!committed) {
      if (handle !== null) {
        try {
          fs.closeSync(handle);
          handle = null;
        } catch { /* Preserve the operation's primary failure. */ }
      }
      try { fs.rmSync(temp, { force: true }); } catch { /* Best-effort pre-commit cleanup. */ }
    }
  }
  if (primaryError) throw primaryError;
}

export function writePrivateStateFile(
  filePath: string,
  data: string | Buffer,
  kind: Exclude<PrivateStateKind, 'directory'> = 'file',
): void {
  ensurePrivateStateDirectory(path.dirname(filePath));
  writePrivateStateFileInParent(filePath, data, kind);
}

/**
 * Atomically replaces one private file under an existing shared state root.
 * The existing parent keeps its mode/ACL; a missing parent is created as
 * Cortex-owned private state. Executables must use an owned private directory.
 */
export function writePrivateStateFileInSharedDirectory(filePath: string, data: string | Buffer): void {
  ensureSharedPrivateFileParent(path.dirname(filePath));
  writePrivateStateFileInParent(filePath, data, 'file');
}

export function assertPrivateState(targetPath: string, kind: PrivateStateKind): void {
  if (process.platform !== 'win32') {
    const expected = kind === 'directory' || kind === 'executable' ? 0o700 : 0o600;
    const actual = fs.statSync(targetPath).mode & 0o777;
    if (actual !== expected) throw new Error(`${targetPath} mode is ${actual.toString(8)}, expected ${expected.toString(8)}`);
    return;
  }

  const acl = windowsAclEntries(targetPath);
  const error = privateWindowsAclError(targetPath, kind, acl);
  if (error) throw error;
}

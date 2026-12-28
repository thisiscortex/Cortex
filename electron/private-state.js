'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const childProcess = require('child_process');
const { randomUUID } = require('crypto');

let currentSid = null;
const securedPrivateDirectories = new Set();
const WINDOWS_IDENTITY_TIMEOUT_MS = 3_000;
const WINDOWS_ACL_TIMEOUT_MS = 3_000;

function run(command, args, purpose, timeout = WINDOWS_ACL_TIMEOUT_MS) {
  const result = childProcess.spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout });
  if (result.error || result.status !== 0) {
    throw new Error(`Could not ${purpose}: ${result.error?.message || result.stderr || result.stdout || `exit ${result.status}`}`);
  }
  return result.stdout;
}

function windowsIdentity() {
  if (!currentSid) {
    currentSid = run('whoami.exe', ['/user', '/fo', 'csv', '/nh'], 'resolve the current Windows user SID', WINDOWS_IDENTITY_TIMEOUT_MS)
      .match(/S-1-(?:\d+-)+\d+/i)?.[0];
  }
  if (!currentSid) throw new Error('Could not resolve the current Windows security identity.');
  return { sid: currentSid };
}

const SDDL_TRUSTEE_SIDS = Object.freeze({
  SY: 'S-1-5-18',
  BA: 'S-1-5-32-544',
  BU: 'S-1-5-32-545',
  WD: 'S-1-1-0',
  AU: 'S-1-5-11',
});

function normalizedSddlTrustee(trustee) {
  const normalized = trustee.trim().toUpperCase();
  // SDDL writes the built-in Administrator (RID 500) as `LA`, so that account
  // never sees its own SID in a saved DACL.
  if (normalized === 'LA') {
    const sid = windowsIdentity().sid.toUpperCase();
    if (/^S-1-5-21-(\d+-){3}500$/.test(sid)) return sid;
  }
  return SDDL_TRUSTEE_SIDS[normalized] || normalized;
}

function savedWindowsDacl(output, target) {
  // `/save` records include the target path. The DACL can follow that path on
  // the same line or the next one, so do not require `D:` at column zero. The
  // SDDL-shaped suffix deliberately cannot match a drive prefix such as D:\\.
  const match = output.match(/(?:^|[\r\n\t ])(D:[A-Z]*(?:\([^\r\n)]*\))*)(?=\r?\n|$)/im);
  if (!match) throw new Error(`Could not parse the Windows SDDL for ${target}: ${output.trim()}`);
  return match[1];
}

function windowsAclEntries(target) {
  const dump = path.join(os.tmpdir(), `cortex-private-acl-${process.pid}-${randomUUID()}.txt`);
  let output = '';
  try {
    run('icacls.exe', [target, '/save', dump, '/c', '/q'], `inspect private Windows state ${target}`);
    output = fs.readFileSync(dump, 'utf16le');
  } finally {
    try { fs.rmSync(dump, { force: true }); } catch { /* ACL diagnostics contain no private bytes. */ }
  }
  const dacl = savedWindowsDacl(output, target);
  const firstAce = dacl.indexOf('(');
  const header = dacl.slice(2, firstAce < 0 ? undefined : firstAce);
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

function windowsTrusteeArgument(trustee) {
  const sid = normalizedSddlTrustee(trustee);
  return /^S-1-(?:\d+-)+\d+$/i.test(sid) ? `*${sid}` : sid;
}

function privateWindowsAclError(target, kind, acl) {
  const sid = windowsIdentity().sid.toUpperCase();
  const userEntries = acl.entries.filter((entry) => entry.trustee === sid);
  const systemEntries = acl.entries.filter((entry) => entry.trustee === 'S-1-5-18');
  if (!acl.protectedDacl || acl.entries.some((entry) => entry.flags.includes('ID'))) {
    return new Error(`${target} still inherits a Windows ACL: ${acl.output}`);
  }
  if (acl.entries.length !== 2 || userEntries.length !== 1 || systemEntries.length !== 1) {
    return new Error(`${target} must grant access only to the current user and SYSTEM: ${acl.output}`);
  }
  const expectedUserFlags = kind === 'directory' ? 'CIOI' : '';
  const exactUser = userEntries[0].type === 'A' && userEntries[0].rights === 'FA'
    && [...(userEntries[0].flags.match(/.{2}/g) || [])].sort().join('') === [...(expectedUserFlags.match(/.{2}/g) || [])].sort().join('');
  const exactSystem = systemEntries[0].type === 'A' && systemEntries[0].rights === 'FA' && systemEntries[0].flags === '';
  return exactUser && exactSystem ? null : new Error(`${target} has unexpected private Windows rights: ${acl.output}`);
}

function repairUnexpectedWindowsAcl(target, kind, acl) {
  const sid = windowsIdentity().sid.toUpperCase();
  const allowed = new Set([sid, 'S-1-5-18']);
  const unexpected = [...new Set(acl.entries.filter((entry) => !allowed.has(entry.trustee)).map((entry) => entry.trustee))];
  if (unexpected.length > 0) {
    run('icacls.exe', [target, '/remove', ...unexpected.map(windowsTrusteeArgument), '/c', '/q'], `remove unexpected Windows trustees from ${target}`);
  }
  run('icacls.exe', [target, '/remove:d', `*${sid}`, '/c', '/q'], `remove unexpected Windows deny rules from ${target}`);
  // `/grant:r` leaves an explicit SYSTEM entry with other inheritance flags in
  // place, so drop every SYSTEM entry before granting the exact one.
  run('icacls.exe', [target, '/remove', '*S-1-5-18', '/c', '/q'], `reset the Windows SYSTEM entries on ${target}`);
  const grant = kind === 'directory' ? '(OI)(CI)F' : 'F';
  run('icacls.exe', [target, '/grant:r', `*${sid}:${grant}`, '*S-1-5-18:F', '/c', '/q'], `restore exact private Windows grants on ${target}`);
}

function assertPrivateState(target, kind) {
  if (process.platform !== 'win32') {
    const expected = kind === 'file' ? 0o600 : 0o700;
    const actual = fs.statSync(target).mode & 0o777;
    if (actual !== expected) throw new Error(`${target} mode is ${actual.toString(8)}, expected ${expected.toString(8)}`);
    return;
  }
  const acl = windowsAclEntries(target);
  const error = privateWindowsAclError(target, kind, acl);
  if (error) throw error;
}

function securePrivateState(target, kind) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) throw new Error(`${path.basename(target)} must not be a symbolic link`);
  if (process.platform !== 'win32') {
    fs.chmodSync(target, kind === 'file' ? 0o600 : 0o700);
  } else {
    const { sid } = windowsIdentity();
    const grant = kind === 'directory' ? '(OI)(CI)F' : 'F';
    run('icacls.exe', [target, '/inheritance:r', '/grant:r', `*${sid}:${grant}`, '*S-1-5-18:F', '/c', '/q'], `secure private Windows state ${target}`);
    let acl = windowsAclEntries(target);
    if (privateWindowsAclError(target, kind, acl)) {
      repairUnexpectedWindowsAcl(target, kind, acl);
      acl = windowsAclEntries(target);
    }
    const error = privateWindowsAclError(target, kind, acl);
    if (error) throw error;
  }
}

function ensurePrivateDir(directory) {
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

function lstatIfExists(target) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function assertPrivateFileTarget(file) {
  if (lstatIfExists(file)?.isSymbolicLink()) {
    throw new Error(`${path.basename(file)} must not be a symbolic link`);
  }
}

function ensurePrivateFileParentWhenMissing(directory) {
  const entry = lstatIfExists(directory);
  if (!entry) {
    ensurePrivateDir(directory);
    return;
  }
  // Follow an existing state-root symlink, but never harden a parent Cortex
  // does not own. A dangling symlink fails closed through statSync.
  if (!fs.statSync(directory).isDirectory()) {
    throw new Error(`${directory} is not a directory`);
  }
}

function writePrivateFileInParent(file, data, options, kind) {
  assertPrivateFileTarget(file);
  const temporary = `${file}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  let handle = null;
  let primaryError = null;
  let committed = false;
  try {
    handle = fs.openSync(temporary, 'wx', kind === 'executable' ? 0o700 : 0o600);
    securePrivateState(temporary, kind);
    fs.writeFileSync(handle, data, { encoding: options.encoding });
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = null;
    fs.renameSync(temporary, file);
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
      try { fs.rmSync(temporary, { force: true }); } catch { /* Best-effort pre-commit cleanup. */ }
    }
  }
  if (primaryError) throw primaryError;
}

function writePrivateFile(file, data, options = {}) {
  ensurePrivateDir(path.dirname(file));
  writePrivateFileInParent(file, data, options, options.executable === true ? 'executable' : 'file');
}

// For one private file living under a user-owned/shared state root. Existing
// parents intentionally retain their mode/ACL; a missing parent is created as
// Cortex-owned private state. This is file-only so callers cannot accidentally
// use it to make executable state under a shared directory.
function writePrivateFileInSharedDir(file, data, options = {}) {
  ensurePrivateFileParentWhenMissing(path.dirname(file));
  writePrivateFileInParent(file, data, options, 'file');
}

module.exports = {
  assertPrivateState,
  ensurePrivateDir,
  securePrivateState,
  writePrivateFile,
  writePrivateFileInSharedDir,
};

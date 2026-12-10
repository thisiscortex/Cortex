import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SESSION_METADATA_DIR } from '@/lib/paths';
import { writePrivateStateFile } from '@/lib/private-state';
import { adoptProjectMarker, readProjectMarker } from './marker';
import { normalizeSessionCwd, sessionCwdKey, stripWindowsVerbatimPrefix } from './path';
import { searchNearbyDirectories } from './search';

/** Volume + file ID + birth time: survives rename/move within one volume, rejects inode reuse. */
export interface DirectoryIdentity {
  readonly dev: string;
  readonly ino: string;
  readonly birth: string;
}

interface DirectoryLocationRecord {
  readonly version: 1;
  readonly original: string;
  readonly current: string;
  readonly identity: DirectoryIdentity;
  /** ID from the folder's `.config.cortex.json`, which survives a copy. */
  readonly projectId?: string;
  readonly updatedAt: string;
}

export interface DirectoryLocation {
  /** An existing directory, or null when neither the path nor its identity can be found. */
  readonly cwd: string | null;
  /** Set when `cwd` was found by identity or marker after the original path disappeared. */
  readonly relocatedFrom?: string;
  /** Several copies carry the project's marker; the user chooses. */
  readonly candidates?: readonly string[];
}

const LOOKUP_RETRY_MS = 60_000;
const failedLookups = new Map<string, number>();

export function directoryIdentity(cwd: string): DirectoryIdentity | null {
  try {
    const stat = fs.statSync(cwd, { bigint: true });
    if (!stat.isDirectory()) return null;
    return { dev: stat.dev.toString(), ino: stat.ino.toString(), birth: stat.birthtimeNs.toString() };
  } catch { return null; }
}

function sameIdentity(a: DirectoryIdentity | null, b: DirectoryIdentity | null): boolean {
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.birth === b.birth;
}

function recordFile(original: string, root?: string): string {
  const key = createHash('sha256').update(sessionCwdKey(original)).digest('hex');
  return path.join(root || SESSION_METADATA_DIR, 'directories', `${key}.json`);
}

function readRecord(file: string, original: string): DirectoryLocationRecord | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as DirectoryLocationRecord;
    const identity = value?.identity;
    if (value?.version !== 1 || sessionCwdKey(value.original) !== sessionCwdKey(original)
      || !normalizeSessionCwd(value.current) || typeof identity?.dev !== 'string'
      || typeof identity.ino !== 'string' || typeof identity.birth !== 'string'
      || (value.projectId !== undefined && typeof value.projectId !== 'string')) return null;
    return value;
  } catch { return null; }
}

function writeRecord(file: string, original: string, current: string, identity: DirectoryIdentity, projectId?: string): void {
  try {
    const record: DirectoryLocationRecord = {
      version: 1, original, current, identity, ...(projectId ? { projectId } : {}), updatedAt: new Date().toISOString(),
    };
    writePrivateStateFile(file, `${JSON.stringify(record)}\n`);
  } catch {
    console.warn('[session-metadata] Could not record a directory location.');
  }
}

function lookupDarwin(identity: DirectoryIdentity): string | null {
  // /.vol/<dev>/<ino> opens a file by ID; lsof reports the descriptor's current path.
  const fd = fs.openSync(`/.vol/${identity.dev}/${identity.ino}`, 'r');
  try {
    const output = execFileSync('/usr/sbin/lsof', ['-a', '-p', String(process.pid), '-d', String(fd), '-Fn'], {
      encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const name = output.split('\n').find((line) => line.startsWith('n'));
    return name ? name.slice(1) : null;
  } finally { fs.closeSync(fd); }
}

const WINDOWS_LOOKUP = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
public static class CortexFileById {
  [StructLayout(LayoutKind.Explicit, Size = 24)]
  struct FileIdDescriptor { [FieldOffset(0)] public int Size; [FieldOffset(4)] public int Type; [FieldOffset(8)] public long FileId; }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern SafeFileHandle OpenFileById(SafeFileHandle volume, ref FileIdDescriptor id, uint access, uint share, IntPtr security, uint flags);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern uint GetFinalPathNameByHandleW(SafeFileHandle handle, StringBuilder path, uint length, uint flags);
  public static string Find(string root, long fileId) {
    using (SafeFileHandle volume = CreateFileW(root, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
      if (volume.IsInvalid) return "";
      FileIdDescriptor id = new FileIdDescriptor { Size = 24, Type = 0, FileId = fileId };
      // FILE_READ_ATTRIBUTES is enough to ask for the handle's final path.
      using (SafeFileHandle handle = OpenFileById(volume, ref id, 0x80, 7, IntPtr.Zero, 0x02000000)) {
        if (handle.IsInvalid) return "";
        StringBuilder path = new StringBuilder(32768);
        uint length = GetFinalPathNameByHandleW(handle, path, 32768, 0);
        return length == 0 || length >= 32768 ? "" : path.ToString();
      }
    }
  }
}
'@
$found = [CortexFileById]::Find($env:CORTEX_VOLUME_ROOT, [long]::Parse($env:CORTEX_FILE_ID))
# Base64 of UTF-8 keeps non-ASCII folder names intact whatever the console code page is.
if ($found) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($found))) }
`;

function lookupWindows(identity: DirectoryIdentity): string | null {
  // Node reports the volume serial as dev; find the mounted drive root carrying it.
  let root: string | null = null;
  for (let code = 67; code <= 90 && !root; code++) {
    const candidate = `${String.fromCharCode(code)}:\\`;
    try { if (fs.statSync(candidate, { bigint: true }).dev.toString() === identity.dev) root = candidate; }
    catch { /* Drive not mounted. */ }
  }
  if (!root) return null;
  // -EncodedCommand runs the script as one unit; `-Command -` reads stdin line by
  // line as if typed, which never completes the here-string holding the C# type.
  const encoded = Buffer.from(WINDOWS_LOOKUP, 'utf16le').toString('base64');
  let output: string;
  try {
    output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      encoding: 'utf8', timeout: 20_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CORTEX_VOLUME_ROOT: root, CORTEX_FILE_ID: BigInt.asIntN(64, BigInt(identity.ino)).toString() },
    });
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr || (error as Error).message || '').trim();
    console.warn(`[session-metadata] Windows folder lookup failed: ${stderr.slice(0, 300)}`);
    return null;
  }
  const value = output.trim();
  return value ? stripWindowsVerbatimPrefix(Buffer.from(value, 'base64').toString('utf8')) : null;
}

const IDENTITY_LOOKUP: Partial<Record<NodeJS.Platform, (identity: DirectoryIdentity) => string | null>> = {
  darwin: lookupDarwin,
  win32: lookupWindows,
};

/** Ask the OS where a directory with this identity lives now. The answer is re-verified. */
export function findDirectoryByIdentity(identity: DirectoryIdentity): string | null {
  // CORTEX_SESSION_METADATA_OS_LOOKUP=0 skips the OS call (e.g. PowerShell blocked by policy); the nearby walk still runs.
  const lookup = process.env.CORTEX_SESSION_METADATA_OS_LOOKUP === '0' ? undefined : IDENTITY_LOOKUP[process.platform];
  if (!lookup) return null;
  const key = `${identity.dev}:${identity.ino}:${identity.birth}`;
  const failedAt = failedLookups.get(key);
  if (failedAt && Date.now() - failedAt < LOOKUP_RETRY_MS) return null;
  try {
    const found = normalizeSessionCwd(lookup(identity));
    if (found && sameIdentity(directoryIdentity(found), identity)) {
      failedLookups.delete(key);
      return found;
    }
  } catch { /* Deleted, other volume, or lookup unavailable. */ }
  if (failedLookups.size >= 256) failedLookups.delete(failedLookups.keys().next().value!);
  failedLookups.set(key, Date.now());
  return null;
}

/**
 * Resolve a recorded directory to where it lives now. An existing directory is
 * remembered by identity so a later rename or move can be followed without the user.
 */
export function locateDirectory(original: string, options: { readonly root?: string } = {}): DirectoryLocation {
  const normalized = normalizeSessionCwd(original);
  if (!normalized) return { cwd: null };
  const file = recordFile(normalized, options.root);
  const record = readRecord(file, normalized);
  const atOriginal = directoryIdentity(normalized);
  const markerId = (dir: string) => readProjectMarker(dir)?.projectId;

  if (record) {
    // Same directory still at its recorded path; pick up a marker written since.
    if (atOriginal && sameIdentity(atOriginal, record.identity)) {
      const projectId = record.projectId || markerId(normalized);
      if (sessionCwdKey(record.current) !== sessionCwdKey(normalized) || projectId !== record.projectId) {
        writeRecord(file, normalized, normalized, atOriginal, projectId);
      }
      return { cwd: normalized };
    }
    // Previously followed move or copy, still valid.
    if (sessionCwdKey(record.current) !== sessionCwdKey(normalized) && sameIdentity(directoryIdentity(record.current), record.identity)) {
      return { cwd: record.current, relocatedFrom: normalized };
    }
    const found = findDirectoryByIdentity(record.identity);
    if (found && sessionCwdKey(found) !== sessionCwdKey(normalized)) {
      writeRecord(file, normalized, found, record.identity, record.projectId);
      return { cwd: found, relocatedFrom: normalized };
    }
    // No OS answer (Linux, a blocked PowerShell, another failure): walk nearby
    // folders once, matching the same identity (renamed/moved) or the project
    // marker (copied, then the original deleted).
    if (!atOriginal) {
      const sameFolder = (dir: string) => sameIdentity(directoryIdentity(dir), record.identity);
      const nearby = searchNearbyDirectories(normalized, (dir) => sameFolder(dir)
        || (!!record.projectId && readProjectMarker(dir)?.projectId === record.projectId), { root: options.root, cacheKey: `locate:${file}` });
      const moved = nearby.find(sameFolder);
      if (moved) {
        writeRecord(file, normalized, moved, record.identity, record.projectId);
        return { cwd: moved, relocatedFrom: normalized };
      }
      if (nearby.length === 1) {
        const identity = directoryIdentity(nearby[0]);
        if (identity) {
          adoptProjectMarker(nearby[0]);
          writeRecord(file, normalized, nearby[0], identity, record.projectId);
          return { cwd: nearby[0], relocatedFrom: normalized };
        }
      }
      if (nearby.length > 1) return { cwd: null, candidates: nearby };
      return { cwd: null };
    }
    // The tracked directory is gone; a different directory now owns the path.
    writeRecord(file, normalized, normalized, atOriginal, markerId(normalized));
    return { cwd: normalized };
  }

  if (!atOriginal) return { cwd: null };
  writeRecord(file, normalized, normalized, atOriginal, markerId(normalized));
  return { cwd: normalized };
}

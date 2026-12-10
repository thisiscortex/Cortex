import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Cross-process "this download directory is in use" protocol.
 *
 * A download/archive directory (`appstore-registry/archives`,
 * `apps/<id>/downloads`, ...) is shared by every installer and by the sweeper
 * (`archive-sweeper.ts`). Completed archives are deleted as soon as the install
 * that consumed them succeeds, so two things must never happen:
 *
 *   - an installer deletes a file another live installer is still extracting;
 *   - the sweeper deletes a file an installer is about to use or is using.
 *
 * Mechanism, all with plain files so it works across processes and survives a
 * crash (a dead pid or an old timestamp is stale and ignored):
 *   `.lease-<pid>-<uuid>`  written by an installer for the lifetime of its work.
 *   `.sweep-<pid>-<uuid>`  written by a deleter (sweeper / last releaser) for the
 *                          few milliseconds it removes files.
 *   `.done.<file name>`    "delete this when the directory is idle": left by an
 *                          installer that finished while another was still live.
 *
 * Handshake (Dekker style): an installer writes its lease FIRST and then looks
 * for a sweep marker; a deleter writes its sweep marker FIRST and then looks for
 * foreign leases. Whatever the interleaving, at least one of them sees the
 * other: the deleter backs off (skips, nothing deleted) or the installer waits
 * for the marker to go away before it touches any file.
 */

const LEASE_PREFIX = '.lease-';
const SWEEP_PREFIX = '.sweep-';
const DONE_PREFIX = '.done.';
/** A lease with a live pid older than this is treated as abandoned (downloads time out after 1 h). */
export const LEASE_STALE_MS = 6 * 60 * 60_000;
/** A sweep marker only exists for the duration of a few unlinks. */
const SWEEP_STALE_MS = 2 * 60_000;

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function markerLive(file: string, staleMs: number, now = Date.now()): boolean {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    if (now - stat.mtimeMs > staleMs) return false;
    // The pid comes from the NAME: the content is written after the file appears,
    // and a marker that exists must count as live even in that instant.
    const match = /^\.(?:lease|sweep)-(\d+)-/.exec(path.basename(file));
    return match !== null && pidAlive(Number(match[1]));
  } catch {
    return false;
  }
}

function markers(dir: string, prefix: string): string[] {
  try {
    return fs.readdirSync(dir).filter((name) => name.startsWith(prefix)).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function writeMarker(dir: string, prefix: string): string {
  const file = path.join(dir, `${prefix}${process.pid}-${crypto.randomUUID()}`);
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx', mode: 0o600 });
  return file;
}

function removeQuietly(file: string): void {
  try { fs.rmSync(file, { force: true }); } catch { /* best effort */ }
}

/** Live leases in `dir` other than `ownLease`. */
export function foreignLiveLeases(dir: string, ownLease?: string): string[] {
  const now = Date.now();
  return markers(dir, LEASE_PREFIX).filter((file) => file !== ownLease && markerLive(file, LEASE_STALE_MS, now));
}

function dropStale(dir: string): void {
  const now = Date.now();
  for (const file of markers(dir, LEASE_PREFIX)) if (!markerLive(file, LEASE_STALE_MS, now)) removeQuietly(file);
  for (const file of markers(dir, SWEEP_PREFIX)) if (!markerLive(file, SWEEP_STALE_MS, now)) removeQuietly(file);
}

/**
 * Run `work` with exclusive use of `dir`, or not at all: returns false (and does
 * nothing) when another live lease holder exists. `ownLease` is ignored so an
 * installer can clean up after itself while it still holds its lease.
 */
export function withExclusiveDir(dir: string, work: () => void, ownLease?: string): boolean {
  let marker: string;
  try { marker = writeMarker(dir, SWEEP_PREFIX); } catch { return false; }
  try {
    dropStale(dir);
    if (foreignLiveLeases(dir, ownLease).length > 0) return false;
    work();
    return true;
  } finally {
    removeQuietly(marker);
  }
}

export interface DirLease {
  readonly dir: string;
  /**
   * Delete the given completed files of this directory now, or - when another
   * install is still live here - mark them to be deleted by whoever leaves last.
   * Only direct children of the directory are ever touched; a symlink is
   * unlinked, never followed.
   */
  discard(files: readonly string[]): void;
  /** Leave the directory. The last live holder also flushes pending `.done.*` marks. */
  release(): void;
}

function unlinkChild(dir: string, name: string): void {
  if (name !== path.basename(name) || name.startsWith('.lease-') || name.startsWith('.sweep-')) return;
  const target = path.join(dir, name);
  try {
    const stat = fs.lstatSync(target);
    if (stat.isFile() || stat.isSymbolicLink()) fs.unlinkSync(target);
  } catch { /* already gone */ }
}

function flushDone(dir: string): void {
  for (const mark of markers(dir, DONE_PREFIX)) {
    unlinkChild(dir, path.basename(mark).slice(DONE_PREFIX.length));
    removeQuietly(mark);
  }
}

/**
 * Take a lease on `dir` (created if absent). Waits while a sweeper is mid-delete.
 * Always `release()` in a `finally`.
 */
export async function acquireDirLease(dir: string, options: { pollMs?: number; maxWaitMs?: number } = {}): Promise<DirLease> {
  const resolved = path.resolve(dir);
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  const pollMs = options.pollMs ?? 25;
  const deadline = Date.now() + (options.maxWaitMs ?? SWEEP_STALE_MS + 5_000);
  for (;;) {
    const lease = writeMarker(resolved, LEASE_PREFIX);
    const now = Date.now();
    const sweeping = markers(resolved, SWEEP_PREFIX).some((file) => markerLive(file, SWEEP_STALE_MS, now));
    if (!sweeping || Date.now() > deadline) {
      let released = false;
      return {
        dir: resolved,
        discard(files) {
          const names = files.map((file) => {
            const abs = path.resolve(file);
            if (path.dirname(abs) !== resolved) throw new Error('A discarded archive must sit directly in its leased directory.');
            return path.basename(abs);
          });
          const done = withExclusiveDir(resolved, () => { for (const name of names) unlinkChild(resolved, name); }, lease);
          if (!done) {
            for (const name of names) {
              try { fs.writeFileSync(path.join(resolved, `${DONE_PREFIX}${name}`), '', { mode: 0o600 }); } catch { /* sweeper will catch it */ }
            }
          }
        },
        release() {
          if (released) return;
          released = true;
          withExclusiveDir(resolved, () => flushDone(resolved), lease);
          removeQuietly(lease);
        },
      };
    }
    removeQuietly(lease);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export const ARCHIVE_LEASE_MARKER_PREFIXES = [LEASE_PREFIX, SWEEP_PREFIX, DONE_PREFIX] as const;

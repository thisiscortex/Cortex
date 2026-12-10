import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * Cross-process "exactly one" lock.
 *
 * `runtime-singleflight.ts` guards a one-shot preparation by pid + age. A
 * daemon that lives for hours needs more: a recycled pid must not look alive,
 * and the process the owner started (the daemon) must be reclaimable when the
 * owner is killed without cleanup. So the lock records the owner's pid AND its
 * OS start time, plus an optional child pid + start time.
 *
 * Acquire is `open(wx)`; takeover of a dead owner's lock runs under a short
 * `mkdir` mutex so two takers can never both delete-and-recreate.
 */

export interface InstanceLockRecord {
  pid: number;
  /** `ps -o lstart=` of `pid` at acquire time; null where the OS cannot say. */
  startedAt: string | null;
  childPid?: number;
  childStartedAt?: string | null;
  label?: string;
  acquiredAt: number;
}

export type InstanceLockResult =
  | { acquired: true; reentrant: boolean; record: InstanceLockRecord; release: () => void; setChild: (pid: number | null) => void }
  | { acquired: false; holder: InstanceLockRecord };

/** OS start time of a pid, or null if it is gone/unknown. Second resolution is enough to defeat pid reuse. */
export function processStartTime(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform === 'win32') return null;
  try {
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function pidExists(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** True only when the pid is running AND is still the process that was recorded. */
export function recordedProcessAlive(pid: number | undefined, startedAt: string | null | undefined): boolean {
  if (!pid || !Number.isInteger(pid) || !pidExists(pid)) return false;
  if (!startedAt) return true; // OS cannot distinguish; trust the pid.
  const now = processStartTime(pid);
  return now === null ? true : now === startedAt;
}

export function readInstanceLock(file: string): InstanceLockRecord | null {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<InstanceLockRecord>;
    if (!value || !Number.isInteger(value.pid)) return null;
    return value as InstanceLockRecord;
  } catch {
    return null;
  }
}

function lockIsLive(record: InstanceLockRecord | null): boolean {
  return !!record && recordedProcessAlive(record.pid, record.startedAt);
}

/** Terminate a recorded child only if it is still the process we started. */
function reapRecordedChild(record: InstanceLockRecord | null): void {
  if (!record?.childPid || !recordedProcessAlive(record.childPid, record.childStartedAt)) return;
  try { process.kill(record.childPid, 'SIGTERM'); } catch { /* gone */ }
  const deadline = Date.now() + 1_500;
  while (Date.now() < deadline && pidExists(record.childPid)) {
    // Short synchronous wait: this path only runs while recovering a dead owner's lock.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  if (pidExists(record.childPid) && recordedProcessAlive(record.childPid, record.childStartedAt)) {
    try { process.kill(record.childPid, 'SIGKILL'); } catch { /* gone */ }
  }
}

function writeRecord(file: string, record: InstanceLockRecord): void {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(record), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function handleFor(file: string, record: InstanceLockRecord, reentrant: boolean): Extract<InstanceLockResult, { acquired: true }> {
  return {
    acquired: true,
    reentrant,
    record,
    release: () => {
      const current = readInstanceLock(file);
      if (current && current.pid === process.pid) fs.rmSync(file, { force: true });
    },
    setChild: (pid) => {
      const current = readInstanceLock(file);
      if (!current || current.pid !== process.pid) return;
      const next: InstanceLockRecord = { ...current };
      if (pid) { next.childPid = pid; next.childStartedAt = processStartTime(pid); }
      else { delete next.childPid; delete next.childStartedAt; }
      writeRecord(file, next);
    },
  };
}

const MUTEX_STALE_MS = 10_000;

export function tryAcquireInstanceLock(file: string, label?: string): InstanceLockResult {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const mine: InstanceLockRecord = {
    pid: process.pid,
    startedAt: processStartTime(process.pid),
    acquiredAt: Date.now(),
    ...(label ? { label } : {}),
  };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // link(2) publishes a fully written file atomically and fails with EEXIST
    // when the lock is held, so a reader never sees a half-written record.
    const staging = `${file}.${process.pid}.${attempt}.stage`;
    try {
      fs.writeFileSync(staging, JSON.stringify(mine), { mode: 0o600 });
      fs.linkSync(staging, file);
      return handleFor(file, mine, false);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    } finally {
      fs.rmSync(staging, { force: true });
    }
    const held = readInstanceLock(file);
    if (held && held.pid === process.pid) return handleFor(file, held, true);
    if (lockIsLive(held)) return { acquired: false, holder: held! };

    // Dead or unreadable owner: take over under a mutex so only one taker proceeds.
    const mutex = `${file}.takeover`;
    try {
      fs.mkdirSync(mutex, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        if (Date.now() - fs.statSync(mutex).mtimeMs > MUTEX_STALE_MS) fs.rmdirSync(mutex);
      } catch { /* raced */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      continue;
    }
    try {
      const again = readInstanceLock(file);
      if (!lockIsLive(again) && !(again && again.pid === process.pid)) {
        reapRecordedChild(again);
        fs.rmSync(file, { force: true });
      }
    } finally {
      try { fs.rmdirSync(mutex); } catch { /* already gone */ }
    }
  }
  const holder = readInstanceLock(file);
  return holder ? { acquired: false, holder } : { acquired: false, holder: { pid: 0, startedAt: null, acquiredAt: 0 } };
}

/** Wait for a lock another process holds; resolves with the acquired lock. */
export async function acquireInstanceLock(
  file: string,
  options: { label?: string; pollMs?: number; signal?: AbortSignal; onWaiting?: (holder: InstanceLockRecord) => void } = {},
): Promise<Extract<InstanceLockResult, { acquired: true }>> {
  let announced = false;
  for (;;) {
    const result = tryAcquireInstanceLock(file, options.label);
    if (result.acquired) return result;
    if (!announced) { announced = true; options.onWaiting?.(result.holder); }
    if (options.signal?.aborted) throw new Error('aborted');
    await new Promise<void>((resolve) => {
      // Keep the waiter alive until the next acquisition attempt. Bun on
      // Windows may otherwise retain the process for its pending top-level
      // promise while never scheduling an unref'ed timer, leaving every
      // non-owner stuck after the first process releases the lock.
      setTimeout(resolve, options.pollMs ?? 400);
    });
  }
}

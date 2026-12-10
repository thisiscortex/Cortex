import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { ChildProcess } from 'child_process';
import { reportServerError } from './observability/server';

/**
 * Lifecycle helpers shared by the detached messenger sidecars.
 *
 * Each sidecar runs `detached`, in its own process group, so an unexpected Next
 * server exit cannot strand the Chromium or MTProto child that holds the
 * messenger login. That isolation used to have no counterpart: nothing stopped
 * a sidecar when the app went away, so it was re-parented to PID 1 and kept
 * answering messages as the user's own account, invisible to an app that no
 * longer knew it existed — and a later start would add a second one on the same
 * login.
 *
 * Three layers close that, and each covers a case the others cannot:
 *
 *  1. the sidecar stops itself once orphaned (bot/shared/orphan-guard.js) —
 *     the only layer that survives SIGKILL of the app;
 *  2. the manager kills the process group as this process exits — immediate,
 *     for the ordinary shutdown;
 *  3. a pid file lets the next app start find and reap a sidecar that outlived
 *     everything else.
 */

interface SidecarPidRecord {
  pid: number;
  /** The script the sidecar was started from, used to prove a pid is ours. */
  script: string;
  startedAt: string;
}

/** SIGTERM a detached sidecar's whole process group, best-effort. */
export function terminateProcessGroup(pid: number | undefined, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (!Number.isInteger(pid) || !pid || pid <= 0) return;
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* already stopped */ }
    return;
  }
  try {
    // Negative pid addresses the group, so a sidecar's own children go too.
    process.kill(-pid, signal);
  } catch {
    // The group is already gone, or the platform does not expose it. Fall back
    // to the process itself rather than leaving it running.
    try { process.kill(pid, signal); } catch { /* already gone */ }
  }
}

export function terminateDetachedProcessGroup(proc: ChildProcess): void {
  terminateProcessGroup(proc.pid);
}

/**
 * Layer 2. Kill the sidecar as this process exits.
 *
 * Only `exit` is hooked, deliberately. Installing SIGINT/SIGTERM listeners here
 * would suppress Node's default termination for the whole server, which is not
 * this module's call to make; layer 1 covers a signal that skips `exit`.
 */
export function registerParentExitCleanup(child: ChildProcess): () => void {
  let parentExiting = false;
  child.on('error', error => reportServerError(error, { operation: 'background', category: 'operational' }));
  child.once('exit', (code, signal) => {
    if (!parentExiting && !['SIGTERM', 'SIGINT', 'SIGKILL'].includes(signal || '')) {
      reportServerError(undefined, { operation: 'process_exit', category: 'operational', exit_code: code ?? undefined });
    }
  });
  const cleanup = () => { parentExiting = true; terminateDetachedProcessGroup(child); };
  process.once('exit', cleanup);
  return () => process.off('exit', cleanup);
}

/**
 * Whether `pid` is a live process this user may signal.
 *
 * EPERM means the pid exists but belongs to someone else, so it is reported as
 * not reapable: the pid has been reused by another user's process and is
 * certainly not our sidecar.
 */
function isReapablePid(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Prove a pid is really the sidecar we recorded before signalling it. PIDs are
 * reused, so liveness alone is not enough: without this a stale pid file could
 * make the app kill an unrelated process.
 */
function commandLineFor(pid: number): string | null {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      return out.trim() || null;
    }
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], {
      encoding: 'utf8',
      timeout: 5000,
    }).trim() || null;
  } catch {
    // A failed probe must not authorise a kill.
    return null;
  }
}

/** Accepts any spawned handle with a pid: a ChildProcess or a node-pty IPty. */
export function writeSidecarPidFile(file: string, child: { pid?: number }, script: string): void {
  if (!child.pid) return;
  const record: SidecarPidRecord = {
    pid: child.pid,
    script,
    startedAt: new Date().toISOString(),
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(record));
  } catch {
    // Losing the pid file only costs layer 3; layers 1 and 2 still apply.
  }
}

export function clearSidecarPidFile(file: string): void {
  try { fs.rmSync(file, { force: true }); } catch { /* already gone */ }
}

function readSidecarPidFile(file: string): SidecarPidRecord | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const pid = Number(raw?.pid);
    const script = typeof raw?.script === 'string' ? raw.script : '';
    if (!Number.isInteger(pid) || pid <= 0 || !script) return null;
    return { pid, script, startedAt: String(raw?.startedAt || '') };
  } catch {
    return null;
  }
}

/**
 * Layer 3. Stop a sidecar left over from a previous app run.
 *
 * Reaped rather than adopted on purpose: the manager talks to a sidecar over
 * the IPC channel it was spawned with, and that channel cannot be re-attached.
 * An adopted sidecar could not be stopped, and could not be handed a Telegram
 * two-step password — a bot the user cannot turn off is worse than one they
 * have to start again.
 *
 * Returns true when something was actually signalled.
 */
export function reapOrphanedSidecar(file: string, script: string, label: string): boolean {
  const record = readSidecarPidFile(file);
  if (!record) return false;

  if (record.pid === process.pid || !isReapablePid(record.pid)) {
    clearSidecarPidFile(file);
    return false;
  }

  // Only ever signal a process we can still see running our own script.
  const commandLine = commandLineFor(record.pid);
  if (!commandLine || !commandLine.includes(script)) {
    clearSidecarPidFile(file);
    return false;
  }

  console.warn(
    `[sidecar] Stopping an orphaned ${label} (pid ${record.pid}, started ${record.startedAt || 'unknown'}): `
    + 'it outlived the app that started it and would keep replying unattended.',
  );
  terminateProcessGroup(record.pid, 'SIGTERM');

  // The sidecar's own shutdown is time-boxed; escalate if it ignores SIGTERM.
  const escalate = setTimeout(() => {
    if (isReapablePid(record.pid) && commandLineFor(record.pid)?.includes(script)) {
      terminateProcessGroup(record.pid, 'SIGKILL');
    }
    const latest = readSidecarPidFile(file);
    if (latest?.pid === record.pid && latest.script === record.script && latest.startedAt === record.startedAt) clearSidecarPidFile(file);
  }, 6000);
  escalate.unref();

  return true;
}

/**
 * Stop one live process that is proven to be running `script`, without a pid
 * file: for a worker whose own single-instance lock names the pid (the Cortex
 * Reflex subscriber), including one left by an app build that kept no record.
 * Returns true when something was signalled. The same proof as the pid-file
 * path applies: liveness alone never authorises a kill.
 */
export function reapSidecarByPid(pid: number, script: string, label: string): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !isReapablePid(pid)) return false;
  const commandLine = commandLineFor(pid);
  if (!commandLine || !commandLine.includes(script)) return false;
  console.warn(`[sidecar] Stopping a stale ${label} (pid ${pid}) that still holds its single-instance lock.`);
  terminateProcessGroup(pid, 'SIGTERM');
  const escalate = setTimeout(() => {
    if (isReapablePid(pid) && commandLineFor(pid)?.includes(script)) terminateProcessGroup(pid, 'SIGKILL');
  }, 4000);
  escalate.unref();
  return true;
}

/** A closed worker may leave a browser/CLI in its group. Confirm cleanup before releasing ownership. */
export async function drainDetachedProcessGroup(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (!pid) return;
  const alive = () => {
    try { process.kill(process.platform === 'win32' ? pid : -pid, 0); return true; } catch { return false; }
  };
  terminateDetachedProcessGroup(child);
  const deadline = Date.now() + 2000;
  while (alive() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  if (alive()) terminateProcessGroup(pid, 'SIGKILL');
  const killDeadline = Date.now() + 2000;
  while (alive() && Date.now() < killDeadline) await new Promise((resolve) => setTimeout(resolve, 100));
  if (alive()) throw new Error('The messenger process group has not stopped.');
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Cross-instance coordination for held Codex threads. Two Cortex instances
 * (or Cortex and W3I) share one Codex home, so a process one of them keeps
 * warm owns the thread's writer lock and the other one's turn fails with
 * `codex_thread_writer_conflict`. Each instance marks the threads it holds in
 * a per-user directory; a peer that hits the conflict asks for the thread
 * back, and the holder yields when its process is only being kept warm.
 */

const PEER_DIR = path.join(os.tmpdir(), 'cortex-codex-held-threads');
const THREAD_ID = /^[0-9a-z-]{8,80}$/i;
const REQUEST_POLL_MS = 100;
const DEFAULT_REQUEST_TIMEOUT_MS = 8_000;

function usable(threadId: string): boolean {
  return THREAD_ID.test(threadId);
}

function markerPath(threadId: string, ownerPid = process.pid): string {
  return path.join(PEER_DIR, `${threadId}.${ownerPid}.held`);
}

function requestPath(threadId: string): string {
  return path.join(PEER_DIR, `${threadId}.release`);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

function removeQuietly(file: string): void {
  try { fs.unlinkSync(file); } catch { /* already gone */ }
}

/** Live holders of `threadId` in other processes; stale markers are removed. */
function peerHolderPids(threadId: string): number[] {
  let names: string[];
  try {
    names = fs.readdirSync(PEER_DIR);
  } catch {
    return [];
  }
  const prefix = `${threadId}.`;
  const pids: number[] = [];
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith('.held')) continue;
    const pid = Number(name.slice(prefix.length, -'.held'.length));
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
    if (processAlive(pid)) pids.push(pid);
    else removeQuietly(path.join(PEER_DIR, name));
  }
  return pids;
}

export function markCodexThreadHeld(threadId: string): void {
  if (!usable(threadId)) return;
  try {
    fs.mkdirSync(PEER_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(markerPath(threadId), '', { mode: 0o600 });
  } catch {
    // Coordination is best effort; the holder still works without a marker.
  }
}

export function unmarkCodexThreadHeld(threadId: string): void {
  if (usable(threadId)) removeQuietly(markerPath(threadId));
}

export function hasPeerReleaseRequest(threadId: string): boolean {
  return usable(threadId) && fs.existsSync(requestPath(threadId));
}

/**
 * Answers a peer's request. A holder that yields clears it only after its
 * marker is gone, so the peer can tell a release from a refusal.
 */
export function clearPeerReleaseRequest(threadId: string): void {
  if (usable(threadId)) removeQuietly(requestPath(threadId));
}

/**
 * Asks another instance holding `threadId` to release it. Resolves true once
 * no peer holds it, false when none did, it refused (its thread still has
 * background terminals or an operation), or it did not answer in time.
 */
export async function requestPeerReleaseOfCodexThread(
  threadId: string,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<boolean> {
  if (!usable(threadId) || !peerHolderPids(threadId).length) return false;
  const file = requestPath(threadId);
  try {
    fs.writeFileSync(file, String(process.pid), { mode: 0o600 });
  } catch {
    return false;
  }
  try {
    for (let waited = 0; waited < timeoutMs; waited += REQUEST_POLL_MS) {
      await new Promise((resolve) => setTimeout(resolve, REQUEST_POLL_MS));
      if (!peerHolderPids(threadId).length) return true;
      // The holder consumed the request but kept its marker: it refused.
      if (!fs.existsSync(file)) return false;
    }
    return false;
  } finally {
    removeQuietly(file);
  }
}

/** Verifier hook: where markers and requests live. */
export function codexHeldThreadPeerDir(): string {
  return PEER_DIR;
}

/**
 * Serializes every write to the Obsidian vault (full rebuild, per-turn
 * incremental update, LLM sync) so a full rebuild's clearGraphArea() can
 * never race an incremental writer's read-modify-write of a single note.
 *
 * A plain in-process mutex is sufficient — this all runs inside one Node
 * process (the Next.js server, or the Electron main process's embedded
 * server), so there's no need for file locking or a semaphore package.
 */

let locked = false;
const queue: Array<() => void> = [];

/** True while a graph write is in progress. Lets a caller that wants to fail
 * fast (the full-rebuild route) reject instead of queuing behind a long
 * rebuild, without needing to actually acquire the lock. */
export function isGraphLocked(): boolean {
  return locked;
}

/** Run `fn` with exclusive access to the vault. Callers queue in arrival
 * order (FIFO) rather than racing to reacquire. */
export async function withGraphLock<T>(fn: () => Promise<T>): Promise<T> {
  if (locked) {
    await new Promise<void>((resolve) => queue.push(resolve));
  }
  locked = true;
  try {
    return await fn();
  } finally {
    locked = false;
    const next = queue.shift();
    if (next) next();
  }
}

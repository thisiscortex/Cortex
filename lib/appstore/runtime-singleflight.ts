import fs from 'node:fs';
import path from 'node:path';

/**
 * One shared preparation of a machine-wide runtime (managed Python, Docker
 * start, ...) no matter how many apps ask at once.
 *
 * Layer 1 – in process: concurrent callers with the same key share one Promise.
 *   The map lives on `globalThis` because the install route and the engine are
 *   separate Next bundles (same reason host-bridge keeps `grants` there).
 * Layer 2 – across processes: an exclusive lock file (`open 'wx'`) holding pid +
 *   time. A holder whose pid is dead, or older than `staleMs`, is taken over.
 *   Waiters poll until the lock is gone, then run `fn` themselves only if
 *   `isReady()` says the runtime is still not there (so work is done once).
 */

const KEY = Symbol.for('cortex.appstore.runtimeSingleFlight');
type Flights = Map<string, Promise<unknown>>;

function flights(): Flights {
  const g = globalThis as unknown as Record<symbol, Flights | undefined>;
  return (g[KEY] ??= new Map());
}

export interface SingleFlightOptions {
  /** Directory for lock files, e.g. `<data>/runtimes/.locks`. Omit for in-process only. */
  lockDir?: string;
  /** Skip the work when another process already finished it. */
  isReady?: () => boolean | Promise<boolean>;
  staleMs?: number;
  pollMs?: number;
  /** Called when this caller is waiting on someone else's work. */
  onShared?: () => void;
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function tryLock(file: string, staleMs: number): boolean {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      fs.closeSync(fd);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let stale = false;
      try {
        const held = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: number; at?: number };
        stale = !held.pid || !pidAlive(held.pid) || Date.now() - (held.at ?? 0) > staleMs;
      } catch { stale = true; }
      if (!stale) return false;
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}

export function singleFlight<T>(key: string, fn: () => Promise<T>, options: SingleFlightOptions = {}): Promise<T> {
  const map = flights();
  const existing = map.get(key) as Promise<T> | undefined;
  if (existing) { options.onShared?.(); return existing; }

  const run = (async () => {
    if (!options.lockDir) return fn();
    const lock = path.join(options.lockDir, `${key.replace(/[^A-Za-z0-9._-]/g, '_')}.lock`);
    const staleMs = options.staleMs ?? 15 * 60_000;
    const pollMs = options.pollMs ?? 250;
    let shared = false;
    while (!tryLock(lock, staleMs)) {
      if (!shared) { shared = true; options.onShared?.(); }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      if (options.isReady && await options.isReady()) return fn(); // finished elsewhere: fn is the cheap "resolve" path
    }
    try {
      return await fn();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  })();
  map.set(key, run);
  const clear = () => { if (map.get(key) === run) map.delete(key); };
  run.then(clear, clear);
  return run;
}

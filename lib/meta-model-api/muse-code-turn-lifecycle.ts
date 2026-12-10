import type { MuseHostLease } from './muse-code-pool';

/**
 * An interrupt admission is not a stopped turn. When a bounded foreground wait
 * ends first, retain the session listener/writer guard on the same host until
 * its real terminal event or process exit. Other workspaces remain available.
 */
export function createMuseTurnLifecycle(host: MuseHostLease) {
  let settled = false;
  let resolveSettled!: () => void;
  const completion = new Promise<void>((resolve) => { resolveSettled = resolve; });
  const terminalObserved = () => {
    if (settled) return;
    settled = true;
    resolveSettled();
  };
  void host.exited.then(terminalObserved, terminalObserved);

  return {
    get isSettled() { return settled; },
    /** Call for a real terminal event, or a definite rejection before admission. */
    terminalObserved,
    async waitSettled(ms: number): Promise<boolean> {
      if (settled) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          completion.then(() => true),
          new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), ms); }),
        ]);
      } finally { if (timer) clearTimeout(timer); }
    },
    /** Cleanup must release the listener/writer even when its repair fails. */
    deferCleanup(cleanup: () => void | Promise<void>): void {
      const draining = completion.then(cleanup).catch(() => undefined);
      host.retainUntil(draining);
    },
  };
}

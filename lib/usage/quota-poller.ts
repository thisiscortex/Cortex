import type { LiveQuotaResponse, LiveQuotaSnapshot } from './live-quota-types';
import { earliestFutureResetMs, QUOTA_RESET_GRACE_MS } from './quota-cache';
import { quotaResetTimes } from './quota-windows';

export const QUOTA_POLL_MS = 30_000;
export interface QuotaPollSnapshot {
  quota: LiveQuotaSnapshot | null;
  loading: boolean;
  failed: boolean;
  now: number;
}
export const EMPTY_QUOTA_SNAPSHOT: QuotaPollSnapshot = { quota: null, loading: false, failed: false, now: 0 };

/** One resource per provider/renderer. React subscribes only while a composer is visible. */
export function createQuotaPoller(load: (signal: AbortSignal) => Promise<LiveQuotaResponse>, intervalMs = QUOTA_POLL_MS) {
  let snapshot = EMPTY_QUOTA_SNAPSHOT;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  let requestTimeout: ReturnType<typeof setTimeout> | undefined;
  let nextReadAt = 0;
  let lastReadAt = 0;
  let failures = 0;

  const publish = (next: QuotaPollSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!listeners.size || controller) return;
    timer = setTimeout(() => { timer = undefined; void read(); }, Math.max(0, nextReadAt - Date.now()));
  };
  const read = async () => {
    if (!listeners.size || controller) return;
    const request = new AbortController();
    controller = request;
    const timeout = setTimeout(() => request.abort(), 12_000);
    requestTimeout = timeout;
    publish({ ...snapshot, loading: true, now: Date.now() });
    try {
      const data = await load(request.signal);
      if (controller !== request) return;
      if (request.signal.aborted) throw new Error('Quota request timed out');
      failures = data.quota ? 0 : failures + 1;
      publish({ quota: data.quota, loading: false, failed: !data.quota, now: Date.now() });
    } catch {
      if (controller !== request) return;
      failures++;
      // Preserve the last known values on transport failure, explicitly marked stale.
      publish({ ...snapshot, loading: false, failed: true, now: Date.now() });
    } finally {
      clearTimeout(timeout);
      if (controller === request) {
        requestTimeout = undefined;
        controller = null;
        lastReadAt = Date.now();
        nextReadAt = lastReadAt + intervalMs * Math.min(4, 2 ** failures);
        // A window that resets before the next poll is re-read just after the reset.
        const reset = snapshot.quota ? earliestFutureResetMs(quotaResetTimes(snapshot.quota), lastReadAt) : null;
        if (reset != null) nextReadAt = Math.min(nextReadAt, reset + QUOTA_RESET_GRACE_MS + 500);
        schedule();
      }
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      // Deferring the first request lets Strict Mode's mount/cleanup/remount coalesce.
      schedule();
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        clearTimeout(timer);
        clearTimeout(requestTimeout);
        requestTimeout = undefined;
        timer = undefined;
        const previous = controller;
        controller = null; // Fence a late response even when the transport ignores abort.
        previous?.abort();
        if (previous) nextReadAt = 0;
        snapshot = { ...snapshot, loading: false };
      };
    },
    refresh() {
      // A turn end or repeated popover click cannot defeat the shared provider TTL.
      nextReadAt = Math.min(nextReadAt, Math.max(Date.now(), lastReadAt + intervalMs));
      schedule();
    },
  };
}

import type { DiskSpaceReading } from './read-types';

export const DISK_POLL_MS = 60_000;
/** A forced refresh (turn end, ENOSPC) is never closer than this to the previous read. */
export const DISK_REFRESH_MIN_GAP_MS = 2_000;
/** First retry after a failed read; doubles per consecutive failure, capped at 4x the poll interval. */
export const DISK_RETRY_BASE_MS = 15_000;

export interface DiskPollSnapshot { reading: DiskSpaceReading | null; failed: boolean }
export const EMPTY_DISK_SNAPSHOT: DiskPollSnapshot = { reading: null, failed: false };

/** Shared poller (same shape as createQuotaPoller): polls only while someone is subscribed, backs off on failure. */
export function createDiskPoller(load: (signal: AbortSignal) => Promise<DiskSpaceReading>, intervalMs = DISK_POLL_MS) {
  let snapshot = EMPTY_DISK_SNAPSHOT;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  let nextReadAt = 0;
  let lastReadAt = 0;
  let failures = 0;

  const publish = (next: DiskPollSnapshot) => { snapshot = next; listeners.forEach((l) => l()); };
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
    const timeout = setTimeout(() => request.abort(), 20_000);
    try {
      const reading = await load(request.signal);
      if (controller !== request) return;
      failures = 0;
      publish({ reading, failed: false });
    } catch {
      if (controller !== request) return;
      failures++;
      publish({ ...snapshot, failed: true });
    } finally {
      clearTimeout(timeout);
      if (controller === request) {
        controller = null;
        lastReadAt = Date.now();
        nextReadAt = lastReadAt + (failures === 0 ? intervalMs : Math.min(intervalMs * 4, DISK_RETRY_BASE_MS * 2 ** (failures - 1)));
        schedule();
      }
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      schedule();
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        clearTimeout(timer);
        timer = undefined;
        const previous = controller;
        controller = null;
        previous?.abort();
        if (previous) nextReadAt = 0;
      };
    },
    /** Read soon (turn ended / ENOSPC seen), bounded by DISK_REFRESH_MIN_GAP_MS. */
    refresh() {
      nextReadAt = Math.min(nextReadAt, Math.max(Date.now(), lastReadAt + DISK_REFRESH_MIN_GAP_MS));
      schedule();
    },
  };
}

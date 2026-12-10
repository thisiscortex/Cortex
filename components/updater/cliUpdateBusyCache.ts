'use client';

import { useAppStore } from '@/lib/stores/app-store';

/**
 * The single refresher behind the cached `cliUpdateBusy` state.
 *
 * A CLI is only ever replaced right after someone asked for it — an About
 * update job, or an app self-update — so the normal state is "nothing is
 * happening", and standing polling would spend a request every few seconds to
 * learn that. Instead:
 *
 *  - Consumers read the cached value and never fetch on their own.
 *  - A refresh runs on the events that can change it (a composer mounting, the
 *    window regaining focus) and is deduplicated by a short TTL, so any number
 *    of open conversations still cause one request.
 *  - While something IS being replaced, this schedules its own follow-up until
 *    the update clears — that tick is what re-enables the composer, and there
 *    is exactly one of it for the whole app, not one per conversation.
 */
const TTL_MS = 3000;
const WHILE_BUSY_INTERVAL_MS = 4000;

let inFlight: Promise<void> | null = null;
let lastCheckedAt = 0;
let busyTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleWhileBusy(busy: boolean): void {
  if (busyTimer) {
    clearTimeout(busyTimer);
    busyTimer = null;
  }
  if (!busy) return;
  busyTimer = setTimeout(() => {
    busyTimer = null;
    void refreshCliUpdateBusy(true);
  }, WHILE_BUSY_INTERVAL_MS);
}

export async function refreshCliUpdateBusy(force = false): Promise<void> {
  if (inFlight) return inFlight;
  if (!force && Date.now() - lastCheckedAt < TTL_MS) return;
  inFlight = (async () => {
    try {
      const response = await fetch('/api/cli-updates?busy=1', {
        cache: 'no-store',
        headers: { 'X-Cortex-CLI-Check': '1' },
      });
      if (!response.ok) return;
      const payload = await response.json().catch(() => null);
      const busy = Array.isArray(payload?.busy)
        ? payload.busy.filter((entry: unknown): entry is string => typeof entry === 'string')
        : [];
      useAppStore.getState().setCliUpdateBusy(busy);
      scheduleWhileBusy(busy.length > 0);
    } catch {
      // A failed read must never disable a composer. The server still rejects a
      // turn started during an update, which is the guard that actually matters.
    } finally {
      lastCheckedAt = Date.now();
      inFlight = null;
    }
  })();
  return inFlight;
}

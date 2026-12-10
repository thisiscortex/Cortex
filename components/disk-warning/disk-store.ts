import { createDiskPoller } from '@/lib/disk-space/poller';
import { DISK_LEVEL_RANK, type DiskLevel } from '@/lib/disk-space/level';
import type { DiskSpaceReading } from '@/lib/disk-space/read-types';

/** A real "disk full" failure keeps the level critical for this long (statfs may disagree, e.g. quota). */
export const ENOSPC_STICKY_MS = 10 * 60_000;

export interface DiskState {
  level: DiskLevel;
  freeBytes: number | null;
  /** Rank of the level the user dismissed at this app session; null when not dismissed. */
  dismissedRank: number | null;
}
const INITIAL: DiskState = { level: 'unknown', freeBytes: null, dismissedRank: null };

const poller = createDiskPoller(async (signal) => {
  const response = await fetch('/api/disk-space', { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Disk space request failed');
  const data = await response.json() as DiskSpaceReading;
  if (!data || typeof data.level !== 'string') throw new Error('Invalid disk space response');
  return data;
});

let enospcAt = 0;
let dismissedRank: number | null = null;
let state: DiskState = INITIAL;
const listeners = new Set<() => void>();

function recompute() {
  const reading = poller.getSnapshot().reading;
  let level: DiskLevel = reading?.level ?? 'unknown';
  if (enospcAt && Date.now() - enospcAt < ENOSPC_STICKY_MS) level = 'critical';
  const next: DiskState = { level, freeBytes: reading?.freeBytes ?? null, dismissedRank };
  if (next.level !== state.level || next.freeBytes !== state.freeBytes || next.dismissedRank !== state.dismissedRank) {
    state = next;
    listeners.forEach((l) => l());
  }
}

export const diskStore = {
  getSnapshot: () => state,
  /** Subscribes (and so starts polling) only while a visible composer is mounted. */
  subscribe(listener: () => void) {
    listeners.add(listener);
    const stop = poller.subscribe(recompute);
    recompute();
    return () => { listeners.delete(listener); stop(); };
  },
  refresh: () => poller.refresh(),
  /** Called when a send failed with ENOSPC/EDQUOT: escalate immediately and re-read soon. */
  reportDiskFull() {
    enospcAt = Date.now();
    recompute();
    poller.refresh();
  },
  /** Dismiss at the current level; a worse level brings the banner back. */
  dismiss() {
    dismissedRank = DISK_LEVEL_RANK[state.level];
    recompute();
  },
};

export function bannerVisible(s: DiskState): boolean {
  const rank = DISK_LEVEL_RANK[s.level];
  return rank > 0 && (s.dismissedRank === null || rank > s.dismissedRank);
}

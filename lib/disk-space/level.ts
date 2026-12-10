/** Pure free-space level computation. No I/O, safe to import from client and server. */
export const GIB = 1024 ** 3;
/** Below this the warning banner appears. */
export const DISK_LOW_BYTES = 5 * GIB;
/** Once low, the level only clears when free space rises above this (hysteresis). */
export const DISK_RECOVER_BYTES = 5.5 * GIB;
/** Below this, or after a real ENOSPC, the warning is stronger. */
export const DISK_CRITICAL_BYTES = 1 * GIB;

export type DiskLevel = 'ok' | 'low' | 'critical' | 'unknown';

/** Higher is worse. `unknown` never shows a banner, so it ranks with `ok`. */
export const DISK_LEVEL_RANK: Record<DiskLevel, number> = { unknown: 0, ok: 0, low: 1, critical: 2 };

/**
 * `freeBytes === null` means the free-space read failed -> `unknown`.
 * `previous` supplies hysteresis: from low/critical the level stays `low` until
 * free space exceeds DISK_RECOVER_BYTES, so a value hovering at 5 GiB cannot flicker.
 */
export function computeDiskLevel(freeBytes: number | null, previous: DiskLevel = 'ok'): DiskLevel {
  if (freeBytes === null || !Number.isFinite(freeBytes) || freeBytes < 0) return 'unknown';
  if (freeBytes < DISK_CRITICAL_BYTES) return 'critical';
  if (freeBytes < DISK_LOW_BYTES) return 'low';
  if ((previous === 'low' || previous === 'critical') && freeBytes <= DISK_RECOVER_BYTES) return 'low';
  return 'ok';
}

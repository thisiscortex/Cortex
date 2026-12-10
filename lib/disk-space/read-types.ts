import type { DiskLevel } from './level';

/** Response of GET /api/disk-space. Deliberately carries no filesystem path. */
export interface DiskSpaceReading {
  freeBytes: number | null;
  totalBytes: number | null;
  level: DiskLevel;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CORTEX_DATA_DIR } from '@/lib/paths';
import { computeDiskLevel } from './level';
import type { DiskSpaceReading } from './read-types';

export type { DiskSpaceReading };

export const DISK_READ_CACHE_MS = 15_000;
export const DISK_OVERRIDE_ENV = 'CORTEX_DISK_FREE_BYTES_OVERRIDE';

export interface DiskReadDeps {
  statfs: (p: string) => Promise<{ bavail: number | bigint; bsize: number | bigint; blocks: number | bigint }>;
  stat: (p: string) => Promise<{ dev: number | bigint }>;
  paths: string[];
  env: Record<string, string | undefined>;
  now: () => number;
}

const defaultDeps = (): DiskReadDeps => ({
  statfs: (p) => fs.promises.statfs(p),
  stat: (p) => fs.promises.stat(p),
  paths: [CORTEX_DATA_DIR, os.homedir()],
  env: process.env,
  now: Date.now,
});

interface Cache { at: number; key: string; reading: DiskSpaceReading }
const g = globalThis as typeof globalThis & { __cortexDiskSpaceCache?: Cache };

/** The override exists for dev and verifiers only; it is ignored in production builds. */
export function diskOverrideBytes(env: Record<string, string | undefined>): number | null {
  if (env.NODE_ENV === 'production') return null;
  const raw = env[DISK_OVERRIDE_ENV];
  if (raw === undefined || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function nearestExisting(p: string, stat: DiskReadDeps['stat']): Promise<{ dir: string; dev: string } | null> {
  let dir = p;
  for (let i = 0; i < 64; i++) {
    try { return { dir, dev: String((await stat(dir)).dev) }; } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  }
  return null;
}

async function measure(deps: DiskReadDeps): Promise<{ free: number | null; total: number | null }> {
  const seen = new Set<string>();
  let free: number | null = null;
  let total: number | null = null;
  for (const p of deps.paths) {
    try {
      const target = await nearestExisting(p, deps.stat);
      if (!target || seen.has(target.dev)) continue;
      seen.add(target.dev);
      const s = await deps.statfs(target.dir);
      const f = Number(s.bavail) * Number(s.bsize);
      if (!Number.isFinite(f)) continue;
      if (free === null || f < free) { free = f; total = Number(s.blocks) * Number(s.bsize); }
    } catch { /* one path failing must not hide the other volume */ }
  }
  return { free, total };
}

/** Smallest free space across the volumes Cortex writes to. The response never contains a path. */
export async function readDiskSpace(deps: DiskReadDeps = defaultDeps()): Promise<DiskSpaceReading> {
  const override = diskOverrideBytes(deps.env);
  const key = String(override);
  const now = deps.now();
  const cached = g.__cortexDiskSpaceCache;
  if (cached && cached.key === key && now - cached.at < DISK_READ_CACHE_MS) return cached.reading;
  const measured = override !== null ? { free: override, total: (await measure(deps)).total } : await measure(deps);
  const reading: DiskSpaceReading = {
    freeBytes: measured.free,
    totalBytes: measured.total,
    level: computeDiskLevel(measured.free, cached?.reading.level ?? 'ok'),
  };
  g.__cortexDiskSpaceCache = { at: now, key, reading };
  return reading;
}

/** Test hook. */
export function resetDiskSpaceCache() { delete g.__cortexDiskSpaceCache; }

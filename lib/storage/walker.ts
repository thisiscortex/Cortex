import fs from 'node:fs';
import path from 'node:path';

export interface DirUsage {
  bytes: number;
  missing: boolean;
  errorCount: number;
}

export interface WalkOptions {
  signal?: AbortSignal;
  /** Hard links already counted in this scan; share one set across folders. */
  seenLinks?: Set<string>;
  fsApi?: Pick<typeof fs.promises, 'lstat' | 'readdir'>;
}

const DIR_BATCH = 16;
const FILE_BATCH = 64;

function code(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

function allocated(stat: fs.BigIntStats): number {
  // Disk blocks where the platform reports them (what the volume really loses),
  // logical size otherwise.
  const blocks = (stat as { blocks?: bigint }).blocks;
  const bytes = blocks && blocks > BigInt(0) ? blocks * BigInt(512) : stat.size;
  return Number(bytes);
}

async function inBatches<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/**
 * Sums the disk usage of one folder tree. Symlinks are never followed, a hard
 * link is counted once per scan, and a folder that cannot be read counts as an
 * error instead of failing the scan. Only async fs calls are used, so the event
 * loop keeps serving requests while a multi-gigabyte tree is measured.
 */
export async function measureDirectory(root: string, options: WalkOptions = {}): Promise<DirUsage> {
  const { signal, fsApi = fs.promises } = options;
  const seen = options.seenLinks ?? new Set<string>();
  const usage: DirUsage = { bytes: 0, missing: false, errorCount: 0 };
  const abortIfNeeded = () => { if (signal?.aborted) throw Object.assign(new Error('Storage scan aborted'), { name: 'AbortError' }); };

  const count = (stat: fs.BigIntStats) => {
    if (stat.nlink > BigInt(1)) {
      const key = `${stat.dev}:${stat.ino}`;
      if (seen.has(key)) return;
      seen.add(key);
    }
    usage.bytes += allocated(stat);
  };

  let rootStat: fs.BigIntStats;
  try { rootStat = await fsApi.lstat(root, { bigint: true }); } catch (error) {
    if (code(error) === 'ENOENT' || code(error) === 'ENOTDIR') usage.missing = true; else usage.errorCount++;
    return usage;
  }
  if (rootStat.isSymbolicLink()) return usage;
  if (!rootStat.isDirectory()) { count(rootStat); return usage; }
  count(rootStat);

  let frontier = [root];
  while (frontier.length > 0) {
    const next: string[] = [];
    await inBatches(frontier, DIR_BATCH, async (dir) => {
      abortIfNeeded();
      let entries: fs.Dirent[];
      try { entries = await fsApi.readdir(dir, { withFileTypes: true }); } catch { usage.errorCount++; return; }
      await inBatches(entries, FILE_BATCH, async (entry) => {
        const full = path.join(dir, entry.name);
        try {
          const stat = await fsApi.lstat(full, { bigint: true });
          if (stat.isSymbolicLink()) return;
          count(stat);
          if (stat.isDirectory()) next.push(full);
        } catch (error) {
          // A file removed mid-scan is not an error; anything else makes the total a lower bound.
          if (code(error) !== 'ENOENT') usage.errorCount++;
        }
      });
    });
    frontier = next;
  }
  return usage;
}

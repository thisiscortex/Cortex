import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson, assertSafeAppId, readJsonFile } from './fs';
import { APPS_ROOT } from './paths';

const APP_SIZE_STAT_CONCURRENCY = 64;
const APP_SIZE_CACHE_SCHEMA_VERSION = 1;
const APP_SIZE_CACHE_MAX_ENTRIES = 256;
const DEFAULT_APP_SIZE_CACHE_FILE = path.join(APPS_ROOT, '.app-size-cache.json');

interface AppSizeCacheEntry {
  sizeBytes: number;
  scannedAtMs: number;
  installStateUpdatedAt: string;
}

interface AppSizeCacheFile {
  schemaVersion: 1;
  entries: Record<string, AppSizeCacheEntry>;
}

interface AppSizeRuntime {
  cache: AppSizeCacheFile;
  inFlight: Map<string, Promise<number | null>>;
}

interface AppSizeRuntimeRegistry {
  byCacheFile: Map<string, AppSizeRuntime>;
}

const RUNTIME_KEY = '__cortexAppSizeRuntimeV1';

function runtimeRegistry(): AppSizeRuntimeRegistry {
  const root = globalThis as typeof globalThis & { [RUNTIME_KEY]?: AppSizeRuntimeRegistry };
  root[RUNTIME_KEY] ||= { byCacheFile: new Map() };
  return root[RUNTIME_KEY]!;
}

function validCacheEntry(value: unknown): value is AppSizeCacheEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Partial<AppSizeCacheEntry>;
  return Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes! >= 0
    && Number.isSafeInteger(entry.scannedAtMs) && entry.scannedAtMs! >= 0
    && typeof entry.installStateUpdatedAt === 'string';
}

function loadCache(cacheFile: string): AppSizeCacheFile {
  let stored: unknown;
  try {
    stored = readJsonFile<unknown>(cacheFile);
  } catch {
    return { schemaVersion: 1, entries: {} };
  }
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return { schemaVersion: 1, entries: {} };
  }
  const candidate = stored as { schemaVersion?: unknown; entries?: unknown };
  if (candidate.schemaVersion !== APP_SIZE_CACHE_SCHEMA_VERSION
    || !candidate.entries || typeof candidate.entries !== 'object' || Array.isArray(candidate.entries)) {
    return { schemaVersion: 1, entries: {} };
  }
  return {
    schemaVersion: 1,
    entries: Object.fromEntries(
      Object.entries(candidate.entries)
        .filter(([id, entry]) => {
          try { assertSafeAppId(id); } catch { return false; }
          return validCacheEntry(entry);
        })
        .slice(0, APP_SIZE_CACHE_MAX_ENTRIES),
    ),
  };
}

function runtimeFor(cacheFile: string): AppSizeRuntime {
  const absolute = path.resolve(cacheFile);
  const registry = runtimeRegistry();
  let runtime = registry.byCacheFile.get(absolute);
  if (!runtime) {
    runtime = { cache: loadCache(absolute), inFlight: new Map() };
    registry.byCacheFile.set(absolute, runtime);
  }
  return runtime;
}

function writeCache(cacheFile: string, runtime: AppSizeRuntime): void {
  const entries = Object.entries(runtime.cache.entries)
    .sort((left, right) => right[1].scannedAtMs - left[1].scannedAtMs)
    .slice(0, APP_SIZE_CACHE_MAX_ENTRIES);
  runtime.cache = { schemaVersion: 1, entries: Object.fromEntries(entries) };
  atomicWriteJson(cacheFile, runtime.cache);
}

/**
 * Sum regular file sizes without one serial readdir/lstat round trip per entry.
 * Directory batches and file metadata are read with bounded parallelism.
 * Traversal never enqueues a symlink, including a symlink to a directory.
 */
export async function scanAppFolderSizeBytes(root: string): Promise<number | null> {
  try {
    const rootEntry = await lstat(root);
    if (!rootEntry.isDirectory() || rootEntry.isSymbolicLink()) return null;
    const directories = [root];
    const files: string[] = [];
    let directoryCursor = 0;
    while (directoryCursor < directories.length) {
      const batch = directories.slice(directoryCursor, directoryCursor + APP_SIZE_STAT_CONCURRENCY);
      directoryCursor += batch.length;
      const listings = await Promise.all(batch.map(async (directory) => ({
        directory,
        entries: await readdir(directory, { withFileTypes: true }),
      })));
      for (const { directory, entries } of listings) {
        for (const entry of entries) {
          if (entry.isSymbolicLink()) continue;
          const candidate = path.join(directory, entry.name);
          if (entry.isDirectory()) directories.push(candidate);
          else if (entry.isFile()) files.push(candidate);
          else {
            const stats = await lstat(candidate);
            if (stats.isDirectory() && !stats.isSymbolicLink()) directories.push(candidate);
            else if (stats.isFile() && !stats.isSymbolicLink()) files.push(candidate);
          }
        }
      }
    }
    let cursor = 0;
    let total = 0n;
    const workerCount = Math.min(APP_SIZE_STAT_CONCURRENCY, files.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
      let subtotal = 0n;
      while (cursor < files.length) {
        const file = files[cursor++];
        const stats = await lstat(file, { bigint: true });
        if (stats.isFile() && !stats.isSymbolicLink()) subtotal += stats.size;
      }
      total += subtotal;
    }));
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(total);
  } catch {
    return null;
  }
}

export type AppFolderSizeReadMode = 'background-refresh' | 'poll' | 'blocking';

export interface AppFolderSizeSnapshot {
  sizeBytes: number | null;
  refreshing: boolean;
}

export interface AppFolderSizeSnapshotOptions {
  mode?: AppFolderSizeReadMode;
  cacheFile?: string;
}

function refreshKey(id: string, installStateUpdatedAt: string): string {
  return `${id}\u0000${installStateUpdatedAt}`;
}

async function matchingCachedSize(
  id: string,
  root: string,
  installStateUpdatedAt: string,
  cacheFile: string,
  runtime: AppSizeRuntime,
): Promise<number | null> {
  const cached = runtime.cache.entries[id];
  if (!cached || cached.installStateUpdatedAt !== installStateUpdatedAt) return null;
  try {
    const rootEntry = await lstat(root);
    if (rootEntry.isDirectory() && !rootEntry.isSymbolicLink()) return cached.sizeBytes;
  } catch {
    // Fall through and discard the entry. A later reappearance of the same
    // root must be measured again instead of reviving a stale cached total.
  }
  delete runtime.cache.entries[id];
  try { writeCache(cacheFile, runtime); } catch { /* cache writes never break Store status */ }
  return null;
}

function startSizeRefresh(
  id: string,
  root: string,
  installStateUpdatedAt: string,
  cacheFile: string,
  runtime: AppSizeRuntime,
): Promise<number | null> {
  const key = refreshKey(id, installStateUpdatedAt);
  const existing = runtime.inFlight.get(key);
  if (existing) return existing;
  const pending = (async () => {
    const sizeBytes = await scanAppFolderSizeBytes(root);
    if (sizeBytes !== null) {
      runtime.cache.entries[id] = { sizeBytes, scannedAtMs: Date.now(), installStateUpdatedAt };
      try { writeCache(cacheFile, runtime); } catch { /* cache writes never break Store status */ }
    }
    return sizeBytes;
  })();
  runtime.inFlight.set(key, pending);
  void pending.finally(() => {
    if (runtime.inFlight.get(key) === pending) runtime.inFlight.delete(key);
  });
  return pending;
}

/**
 * Read the indefinite revision-bound cache and coordinate one refresh per app.
 * Store opens use `background-refresh`; `poll` observes that refresh without
 * starting another; `blocking` is reserved for focused verification/benchmarks.
 */
export async function appFolderSizeSnapshot(
  id: string,
  root: string,
  installStateUpdatedAt: string,
  options: AppFolderSizeSnapshotOptions = {},
): Promise<AppFolderSizeSnapshot> {
  assertSafeAppId(id);
  const cacheFile = path.resolve(options.cacheFile ?? DEFAULT_APP_SIZE_CACHE_FILE);
  const runtime = runtimeFor(cacheFile);
  const key = refreshKey(id, installStateUpdatedAt);
  if (options.mode === 'poll') {
    const refreshing = runtime.inFlight.has(key);
    return {
      sizeBytes: await matchingCachedSize(id, root, installStateUpdatedAt, cacheFile, runtime),
      refreshing,
    };
  }

  const sizeBytes = await matchingCachedSize(id, root, installStateUpdatedAt, cacheFile, runtime);
  if (options.mode === 'blocking') {
    return {
      sizeBytes: sizeBytes ?? await startSizeRefresh(id, root, installStateUpdatedAt, cacheFile, runtime),
      refreshing: false,
    };
  }
  startSizeRefresh(id, root, installStateUpdatedAt, cacheFile, runtime);
  return { sizeBytes, refreshing: true };
}

/** Blocking compatibility helper used by local benchmarks and focused tests. */
export async function cachedAppFolderSizeBytes(
  id: string,
  root: string,
  installStateUpdatedAt: string,
  options: Pick<AppFolderSizeSnapshotOptions, 'cacheFile'> = {},
): Promise<number | null> {
  return (await appFolderSizeSnapshot(id, root, installStateUpdatedAt, {
    ...options,
    mode: 'blocking',
  })).sizeBytes;
}

/** Test-only reset which simulates a fresh Next process reading the JSON cache. */
export function resetAppSizeCacheRuntimeForTests(cacheFile: string): void {
  runtimeRegistry().byCacheFile.delete(path.resolve(cacheFile));
}

import type fs from 'node:fs';

interface MemoEntry {
  readonly revision: string;
  readonly value: unknown;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexSessionCatalogFileMemos: Map<string, Map<string, MemoEntry>> | undefined;
}

// Held on globalThis so separate Next route bundles share one set of parsed files.
const memos = globalThis.__cortexSessionCatalogFileMemos ??= new Map<string, Map<string, MemoEntry>>();

function fileRevision(stat: fs.Stats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

export interface CatalogFileMemoScan<T> {
  /**
   * Returns the value parsed for this exact file revision, or reads it. `stat`
   * must predate the read: a write landing mid-read then changes the revision
   * and the next scan rereads. A throwing read is not remembered.
   */
  read(filePath: string, stat: fs.Stats, reader: () => T): T;
  /** Publishes this scan's entries, which also forgets every file it did not visit. */
  commit(): void;
}

/** One scan's view of a scope's per-file metadata, bounded by that scan's file count. */
export function beginCatalogFileMemoScan<T>(scope: string): CatalogFileMemoScan<T> {
  const previous = memos.get(scope);
  const next = new Map<string, MemoEntry>();
  return {
    read(filePath, stat, reader) {
      const revision = fileRevision(stat);
      const cached = previous?.get(filePath);
      if (cached?.revision === revision) {
        next.set(filePath, cached);
        return cached.value as T;
      }
      const value = reader();
      next.set(filePath, { revision, value });
      return value;
    },
    commit() {
      memos.set(scope, next);
    },
  };
}

export function catalogFileMemoSizeForTest(scope: string): number {
  return memos.get(scope)?.size ?? 0;
}

export function resetCatalogFileMemosForTest(): void {
  memos.clear();
}

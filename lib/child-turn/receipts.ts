import fs from 'node:fs';
import path from 'node:path';
import { CORTEX_DATA_DIR } from '@/lib/paths';

/**
 * Durable receipts for operations a parent turn starts and polls (delegation
 * batches, Council runs). The in-memory map stays the source of truth while the
 * host runs; this file only lets a finished receipt, and the refusal to run the
 * same request twice, survive a restart.
 *
 * A receipt that was still running when the host stopped is never revived as
 * running: the owner of this module marks it failed (`host_restarted`) on load.
 * "Missing or restarted" must never read as success.
 */
const MAX_FILE_BYTES = 48 * 1024 * 1024;
const SAVE_DELAY_MS = 250;

declare global {
  // eslint-disable-next-line no-var
  var __cortexReceiptDirOverride: string | undefined;
  // eslint-disable-next-line no-var
  var __cortexReceiptExitHook: boolean | undefined;
  // eslint-disable-next-line no-var
  var __cortexReceiptFlushers: Map<string, () => void> | undefined;
}

export function receiptsDirectory(): string {
  return globalThis.__cortexReceiptDirOverride ?? path.join(CORTEX_DATA_DIR, 'receipts');
}

export function __setReceiptDirectoryForTest(directory: string | undefined): void {
  globalThis.__cortexReceiptDirOverride = directory;
}

interface ReceiptFile<T> { version: number; savedAt: string; records: T[] }

/** The stored records, or null when there is no usable file. A corrupt file is set aside, never deleted. */
export function loadReceiptRecords<T>(name: string, version: number): T[] | null {
  const file = path.join(receiptsDirectory(), `${name}.json`);
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error('unusable receipt file');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as ReceiptFile<T>;
    if (parsed?.version !== version || !Array.isArray(parsed.records)) throw new Error('unsupported receipt file');
    return parsed.records;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* best effort */ }
    return null;
  }
}

export function saveReceiptRecords<T>(name: string, version: number, records: readonly T[]): void {
  const directory = receiptsDirectory();
  const file = path.join(directory, `${name}.json`);
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const body = JSON.stringify({ version, savedAt: new Date().toISOString(), records: [...records] } satisfies ReceiptFile<T>);
    if (Buffer.byteLength(body) > MAX_FILE_BYTES) return;
    fs.writeFileSync(temporary, body, { mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch {
    try { fs.unlinkSync(temporary); } catch { /* nothing to clean */ }
    // A receipt that cannot be stored must not fail the operation it describes.
  }
}

export interface ReceiptPersister {
  /** Coalesces bursts of changes into one write. */
  schedule(): void;
  /** Writes now (used on exit and by tests). */
  flush(): void;
}

export function createReceiptPersister<T>(name: string, version: number, snapshot: () => readonly T[]): ReceiptPersister {
  let timer: NodeJS.Timeout | null = null;
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    saveReceiptRecords(name, version, snapshot());
  };
  // Keyed by name: a development reload re-creates this persister and must replace the old one.
  const flushers = globalThis.__cortexReceiptFlushers ??= new Map();
  flushers.set(name, flush);
  if (!globalThis.__cortexReceiptExitHook) {
    globalThis.__cortexReceiptExitHook = true;
    process.on('exit', () => { for (const run of globalThis.__cortexReceiptFlushers?.values() ?? []) { try { run(); } catch { /* exiting */ } } });
  }
  return {
    schedule() {
      if (timer) return;
      timer = setTimeout(flush, SAVE_DELAY_MS);
      timer.unref?.();
    },
    flush,
  };
}

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { META_CODEX_SESSIONS_DIR, STATE_DIR } from '@/lib/paths';
import { listAntigravityUsageFiles, parseAntigravityUsageFile } from './antigravity-scanner';
import { listClaudeUsageFiles, parseClaudeUsageFile } from './claude-scanner';
import { APP_SERVER_USAGE_PARSER_VERSION, listCodexUsageFiles, listMetaUsageFiles, parseCodexUsageFile, parseMetaUsageFile } from './codex-scanner';
import type { UsageFileSummary, UsageProvider, UsageScanIndex, UsageScanProgress } from './types';

const CACHE_VERSION = 5;
const USAGE_CACHE_FILE = path.join(STATE_DIR, 'usage-cache.json');
const SCAN_YIELD_EVERY = 20;
const SCAN_TTL_MS = 60_000;
const PARSER_VERSIONS: Record<UsageProvider, number> = { claude: 0, codex: APP_SERVER_USAGE_PARSER_VERSION, meta: APP_SERVER_USAGE_PARSER_VERSION, antigravity: 0 };

interface PersistedUsageCache {
  v: number;
  scannedAt: string;
  files: Record<string, UsageFileSummary>;
}

interface ScanState {
  index: UsageScanIndex | null;
  loaded: boolean;
  pending: Promise<void> | null;
  progress: UsageScanProgress | null;
}

// Next can instantiate this module separately for each route. Share one scan
// across summary/quota/sessions and development hot reloads in this process.
const processState = globalThis as typeof globalThis & { __cortexUsageScans?: Map<string, ScanState> };
const scanStates = processState.__cortexUsageScans ??= new Map();
const scanState = scanStates.get(STATE_DIR) || { index: null, loaded: false, pending: null, progress: null };
scanStates.set(STATE_DIR, scanState);

export function getUsageScanState(options: { refresh?: boolean } = {}): {
  index: UsageScanIndex;
  scanning?: UsageScanProgress;
} {
  const indexAgeMs = scanState.index ? Date.now() - Date.parse(scanState.index.scannedAt) : Infinity;
  if (!scanState.pending && (!scanState.loaded || options.refresh || indexAgeMs > SCAN_TTL_MS)) {
    void startUsageScan(false);
  }
  return { index: scanState.index || emptyIndex(), scanning: scanState.progress || undefined };
}

/** Read the last published usage index without starting or refreshing a transcript scan. */
export function getUsageScanSnapshot(): UsageScanIndex {
  return scanState.index || emptyIndex();
}

export async function waitForUsageScan(options: { refresh?: boolean } = {}): Promise<UsageScanIndex> {
  getUsageScanState(options);
  if (scanState.pending) await scanState.pending;
  return scanState.index || emptyIndex();
}

function startUsageScan(refresh: boolean): Promise<void> {
  scanState.progress = { pct: 0, processed: 0, total: 0 };
  scanState.pending = scanUsageFiles(refresh)
    .catch((error) => {
      console.warn('[usage] scan failed:', error);
    })
    .finally(() => {
      scanState.progress = null;
      scanState.pending = null;
    });
  return scanState.pending;
}

async function scanUsageFiles(refresh: boolean): Promise<void> {
  await yieldToEventLoop();

  const previous = refresh ? emptyIndex() : (scanState.index || await loadPersistedIndex());
  scanState.loaded = true;
  scanState.index = previous;
  const canPublishPartial = Object.keys(previous.files).length === 0;
  const filePaths = Array.from(new Set([
    ...listClaudeUsageFiles(),
    ...listCodexUsageFiles(),
    ...listMetaUsageFiles(),
    ...listAntigravityUsageFiles(),
  ])).sort().reverse();
  const nextFiles: Record<string, UsageFileSummary> = {};
  const total = filePaths.length;
  let processed = 0;
  let reparsed = 0;

  scanState.progress = { pct: total ? 0 : 100, processed, total };

  for (const filePath of filePaths) {
    processed++;
    const provider = providerForUsagePath(filePath);
    try {
      const stat = await fs.promises.stat(filePath);
      const cached = previous.files[filePath];
      if (
        cached &&
        cached.provider === provider &&
        (cached.parserVersion || 0) === PARSER_VERSIONS[provider] &&
        cached.mtimeMs === stat.mtimeMs &&
        cached.size === stat.size
      ) {
        nextFiles[filePath] = cached;
      } else {
        nextFiles[filePath] = await parseUsageFile(provider, filePath, stat);
        reparsed++;
      }
    } catch (error: any) {
      nextFiles[filePath] = {
        provider,
        filePath,
        mtimeMs: 0,
        size: 0,
        events: [],
        warnings: [`Could not stat or parse file: ${error?.message || String(error)}`],
      };
    }

    scanState.progress = {
      pct: total ? Math.round((processed / total) * 100) : 100,
      processed,
      total,
    };

    if (processed % SCAN_YIELD_EVERY === 0) {
      if (canPublishPartial) {
        scanState.index = { scannedAt: new Date().toISOString(), files: { ...nextFiles } };
      }
      await yieldToEventLoop();
    }
  }

  scanState.index = {
    scannedAt: new Date().toISOString(),
    files: nextFiles,
  };
  if (reparsed > 0 || Object.keys(previous.files).length !== total) await persistIndex(scanState.index);
  if (reparsed > 0) console.info(`[usage] scan complete: ${processed} files, ${reparsed} parsed`);
}

function isCodexPath(filePath: string): boolean {
  return /(?:^|[/\\])\.codex[/\\]sessions[/\\]/.test(filePath) || /[/\\]rollout-.*\.jsonl(?:\.zst)?$/i.test(filePath);
}

function isMetaPath(filePath: string): boolean {
  const relative = path.relative(META_CODEX_SESSIONS_DIR, filePath);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
}

function isAntigravityPath(filePath: string): boolean {
  return /(?:^|[/\\])\.gemini[/\\]antigravity(?:-cli|-ide)?[/\\]brain[/\\]/.test(filePath)
    && /[/\\]\.system_generated[/\\]logs[/\\]transcript(?:_full)?\.jsonl$/i.test(filePath);
}

function providerForUsagePath(filePath: string): UsageProvider {
  if (isMetaPath(filePath)) return 'meta';
  if (isCodexPath(filePath)) return 'codex';
  if (isAntigravityPath(filePath)) return 'antigravity';
  return 'claude';
}

async function parseUsageFile(provider: UsageProvider, filePath: string, stat: fs.Stats): Promise<UsageFileSummary> {
  if (provider === 'codex') return parseCodexUsageFile(filePath, stat);
  if (provider === 'meta') return parseMetaUsageFile(filePath, stat);
  if (provider === 'antigravity') return parseAntigravityUsageFile(filePath, stat);
  return parseClaudeUsageFile(filePath, stat);
}

async function loadPersistedIndex(): Promise<UsageScanIndex> {
  try {
    const raw = JSON.parse(await fs.promises.readFile(USAGE_CACHE_FILE, 'utf8')) as PersistedUsageCache;
    if (raw?.v !== CACHE_VERSION || !raw.files || typeof raw.files !== 'object') return emptyIndex();
    return {
      scannedAt: raw.scannedAt || new Date(0).toISOString(),
      files: raw.files,
    };
  } catch {
    return emptyIndex();
  }
}

async function persistIndex(index: UsageScanIndex): Promise<void> {
  const tmp = path.join(STATE_DIR, '.cortex-run', 'usage-cache', `${randomUUID()}.tmp`);
  try {
    await fs.promises.mkdir(path.dirname(tmp), { recursive: true });
    const handle = await fs.promises.open(tmp, 'w');
    try {
      await handle.write(`{"v":${CACHE_VERSION},"scannedAt":${JSON.stringify(index.scannedAt)},"files":{`);
      let separator = '';
      for (const [filePath, file] of Object.entries(index.files)) {
        await handle.write(`${separator}${JSON.stringify(filePath)}:${JSON.stringify(file)}`);
        separator = ',';
      }
      await handle.write('}}');
    } finally {
      await handle.close();
    }
    await fs.promises.rename(tmp, USAGE_CACHE_FILE);
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => undefined);
    console.warn('[usage] could not persist usage cache:', error);
  }
}

function emptyIndex(): UsageScanIndex {
  return { scannedAt: new Date(0).toISOString(), files: {} };
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as zlib from 'node:zlib';

/**
 * Codex "paginated history" segments.
 *
 * `thread/revert` (and Codex Desktop's rewind/edit) never edits a rollout.
 * It writes a new segment `rollout-<ts>-<threadId>_<segmentId>.jsonl` whose
 * `session_meta.payload.history_base` says the effective history is the base
 * file's bytes before `end_byte_offset`, followed by the segment's own records.
 * The base is named by its history id: a thread id for a plain rollout, or a
 * segment id for an earlier segment, so segments chain. New records are only
 * written to the newest segment, which is the thread's live head.
 *
 * Readers that expect one JSONL file (the full parser and the page worker)
 * read an effective-history file materialized here instead of the head.
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_ONLY = new RegExp(`^${UUID}$`, 'i');
const ROLLOUT_NAME = new RegExp(`^rollout-(.+)-(${UUID})(?:_(${UUID}))?\\.jsonl(?:\\.zst)?$`, 'i');
const MAX_CHAIN_DEPTH = 32;
const MAX_HEADER_BYTES = 4 * 1024 * 1024;
const MAX_ZSTD_BYTES = 512 * 1024 * 1024;
const COPY_CHUNK_BYTES = 1024 * 1024;
const MAX_HEADER_CACHE = 512;

const ROLLOUT_START = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})$/;

/**
 * When Codex created the rollout, read from its file name (local time, so only
 * differences between two files are meaningful). Null when the name carries no
 * parseable stamp.
 */
export function rolloutFileStartMs(filePath: string): number | null {
  const match = ROLLOUT_NAME.exec(path.basename(filePath));
  const stamp = match ? ROLLOUT_START.exec(match[1]) : null;
  if (!stamp) return null;
  const [year, month, day, hour, minute, second] = stamp.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

export interface RolloutFileIdentity {
  readonly threadId: string;
  /** Present only on a paginated history segment. */
  readonly segmentId: string | null;
  /** The id a later `history_base.thread_id` uses to name this file. */
  readonly historyId: string;
}

export function rolloutFileIdentity(filePath: string): RolloutFileIdentity | null {
  const match = ROLLOUT_NAME.exec(path.basename(filePath));
  if (!match) return null;
  const threadId = match[2].toLowerCase();
  const segmentId = match[3]?.toLowerCase() || null;
  return { threadId, segmentId, historyId: segmentId || threadId };
}

/**
 * Whether `candidate` replaces `current` as its thread's live file. Codex only
 * writes to the newest segment; segment ids are time-ordered UUIDv7 values.
 */
export function supersedesRolloutHead(candidate: RolloutFileIdentity, current: RolloutFileIdentity): boolean {
  if (!candidate.segmentId) return false;
  if (!current.segmentId) return true;
  return candidate.segmentId > current.segmentId;
}

export interface RolloutHistoryBase {
  readonly historyId: string;
  readonly endByteOffset: number;
  readonly endOrdinalExclusive: number | null;
}

interface RolloutHeader {
  /** Bytes of the first line including its newline; 0 when it is not a session_meta. */
  readonly metaBytes: number;
  readonly metaOrdinal: number | null;
  readonly base: RolloutHistoryBase | null;
}

/** One chain file. Compressed data is decoded only when bytes are needed. */
interface ChainLink {
  readonly filePath: string;
  readonly stat: fs.Stats;
  readonly revision: string;
  readonly header: RolloutHeader;
  size(): number;
  readRange(start: number, end: number, sink: (chunk: Buffer) => void): void;
}

export type RolloutHistoryChain =
  | { readonly ok: true; readonly links: readonly ChainLink[] }
  | { readonly ok: false; readonly reason: string };

const headerCache = new Map<string, RolloutHeader | null>();

function statRevision(stat: fs.Stats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseHeader(firstLine: Buffer, terminated: boolean): RolloutHeader | null {
  let entry: any;
  try {
    entry = JSON.parse(firstLine.toString('utf8'));
  } catch {
    return null;
  }
  if (entry?.type !== 'session_meta' || !terminated) return { metaBytes: 0, metaOrdinal: null, base: null };
  const raw = entry.payload?.history_base;
  const historyId = typeof raw?.thread_id === 'string' && UUID_ONLY.test(raw.thread_id) ? raw.thread_id.toLowerCase() : null;
  const endByteOffset = numberValue(raw?.end_byte_offset);
  const base = raw && historyId && endByteOffset !== null
    ? { historyId, endByteOffset, endOrdinalExclusive: numberValue(raw.end_ordinal_exclusive) }
    : null;
  // A base that is present but malformed must not silently become "no base".
  if (raw && !base) return null;
  return { metaBytes: firstLine.length + 1, metaOrdinal: numberValue(entry.ordinal), base };
}

function decompress(filePath: string): Buffer {
  const native = (zlib as typeof zlib & {
    zstdDecompressSync?: (input: Buffer, options?: { maxOutputLength?: number }) => Buffer;
  }).zstdDecompressSync;
  if (typeof native === 'function') {
    return native(fs.readFileSync(filePath), { maxOutputLength: MAX_ZSTD_BYTES });
  }
  // Preserve the established fallback on older Node runtimes and macOS hosts
  // that already provide the zstd CLI.
  return execFileSync('zstd', ['-dc', filePath], { maxBuffer: MAX_ZSTD_BYTES, stdio: ['ignore', 'pipe', 'ignore'] });
}

function firstLineOf(data: Buffer): { line: Buffer; terminated: boolean } {
  const newline = data.indexOf(0x0a);
  return newline < 0 ? { line: data, terminated: false } : { line: data.subarray(0, newline), terminated: true };
}

function readPlainFirstLine(filePath: string): { line: Buffer; terminated: boolean } | null {
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunks: Buffer[] = [];
    const buffer = Buffer.alloc(64 * 1024);
    let position = 0;
    while (position < MAX_HEADER_BYTES) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, position);
      if (!read) return { line: Buffer.concat(chunks), terminated: false };
      const newline = buffer.subarray(0, read).indexOf(0x0a);
      if (newline >= 0) {
        chunks.push(Buffer.from(buffer.subarray(0, newline)));
        return { line: Buffer.concat(chunks), terminated: true };
      }
      chunks.push(Buffer.from(buffer.subarray(0, read)));
      position += read;
    }
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function readPlainRange(filePath: string, start: number, end: number, sink: (chunk: Buffer) => void): void {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(COPY_CHUNK_BYTES, Math.max(1, end - start)));
    let position = start;
    while (position < end) {
      const read = fs.readSync(fd, buffer, 0, Math.min(buffer.length, end - position), position);
      if (!read) throw new Error('Rollout ended before the recorded history offset.');
      sink(Buffer.from(buffer.subarray(0, read)));
      position += read;
    }
  } finally {
    fs.closeSync(fd);
  }
}

function loadLink(filePath: string): ChainLink | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  const revision = statRevision(stat);
  const compressed = filePath.endsWith('.zst');
  let data: Buffer | null = null;
  const decoded = () => (data ??= decompress(filePath));
  const key = `${filePath}\0${revision}`;
  let header = headerCache.get(key);
  if (header === undefined) {
    try {
      const first = compressed ? firstLineOf(decoded()) : readPlainFirstLine(filePath);
      header = first ? parseHeader(first.line, first.terminated) : null;
    } catch {
      header = null;
    }
    headerCache.set(key, header);
    if (headerCache.size > MAX_HEADER_CACHE) headerCache.delete(headerCache.keys().next().value!);
  }
  if (!header) return null;
  return {
    filePath,
    stat,
    revision,
    header,
    size: () => (compressed ? decoded().length : stat.size),
    readRange(start, end, sink) {
      if (!compressed) return readPlainRange(filePath, start, end, sink);
      const bytes = decoded();
      if (end > bytes.length) throw new Error('Rollout ended before the recorded history offset.');
      sink(bytes.subarray(start, end));
    },
  };
}

/**
 * Bounded first-line read for the history-base question. A first line longer
 * than the prefix cap, a decoder failure, or a timeout is inconclusive
 * (null): the caller falls back to the full header read, which is slower but
 * byte-identical to the old behavior. Definitive answers only fast-path cases
 * the full read would agree with.
 */
const HISTORY_BASE_PREFIX_BYTES = 256 * 1024;
const HISTORY_BASE_PROBE_TIMEOUT_MS = 2000;
const historyBaseCache = new Map<string, { revision: string; hasBase: boolean }>();
const MAX_HISTORY_BASE_CACHE = 2048;

function firstLineOfZstdPrefix(filePath: string): { line: Buffer; terminated: boolean } | null {
  let result;
  try {
    result = spawnSync('zstd', ['-dc', '--', filePath], {
      encoding: null,
      maxBuffer: HISTORY_BASE_PREFIX_BYTES,
      timeout: HISTORY_BASE_PROBE_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
  if (result.error && (result.error as NodeJS.ErrnoException).code !== 'ENOBUFS') return null;
  if (!result.error && result.status !== 0) return null;
  const output = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout || '');
  return firstLineOf(output.subarray(0, HISTORY_BASE_PREFIX_BYTES));
}

function peekHistoryBase(filePath: string): boolean | null {
  try {
    const first = filePath.endsWith('.zst') ? firstLineOfZstdPrefix(filePath) : readPlainFirstLine(filePath);
    if (!first || !first.terminated) return null;
    const header = parseHeader(first.line, true);
    if (!header) return false;
    return header.base !== null;
  } catch {
    return null;
  }
}

/** Cheap check (cached per file revision) for whether a file needs chain resolution. */
export function rolloutHasHistoryBase(filePath: string): boolean {
  if (!rolloutFileIdentity(filePath)?.segmentId) return false;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    historyBaseCache.delete(filePath);
    return false;
  }
  const revision = statRevision(stat);
  const cached = historyBaseCache.get(filePath);
  if (cached && cached.revision === revision) {
    historyBaseCache.delete(filePath);
    historyBaseCache.set(filePath, cached);
    return cached.hasBase;
  }
  const peeked = peekHistoryBase(filePath);
  // Inconclusive prefixes (truncated first lines, decoder failures) fall back
  // to the full header read: same answer as before, just slower.
  // A valid prefix on a truncated tail reports the base; chain resolution
  // still fails closed there, and every caller degrades to the head file.
  const hasBase = peeked ?? !!loadLink(filePath)?.header.base;
  historyBaseCache.set(filePath, { revision, hasBase });
  if (historyBaseCache.size > MAX_HISTORY_BASE_CACHE) historyBaseCache.delete(historyBaseCache.keys().next().value!);
  return hasBase;
}

/**
 * Resolve a head file to its chain, root first, from headers alone. `locate`
 * maps a history id to a file. Fails closed on a missing or unreadable base, a
 * cycle, or a chain deeper than the bound.
 */
export function resolveRolloutHistoryChain(
  headPath: string,
  locate: (historyId: string) => string | null,
): RolloutHistoryChain {
  const links: ChainLink[] = [];
  const seen = new Set<string>();
  let filePath: string | null = headPath;
  while (filePath) {
    if (links.length >= MAX_CHAIN_DEPTH) return { ok: false, reason: 'chain_too_deep' };
    const identity = rolloutFileIdentity(filePath);
    if (!identity || seen.has(identity.historyId)) return { ok: false, reason: 'chain_cycle' };
    seen.add(identity.historyId);
    const link = loadLink(filePath);
    if (!link) return { ok: false, reason: 'link_unreadable' };
    links.unshift(link);
    const base = link.header.base;
    if (!base) break;
    filePath = locate(base.historyId);
    if (!filePath) return { ok: false, reason: 'base_missing' };
  }
  return { ok: true, links };
}

function lastLineBefore(link: ChainLink, offset: number): string | null {
  const chunks: Buffer[] = [];
  link.readRange(Math.max(link.header.metaBytes, offset - COPY_CHUNK_BYTES), offset, (chunk) => chunks.push(chunk));
  const text = Buffer.concat(chunks).toString('utf8').replace(/\n$/, '');
  return text.slice(text.lastIndexOf('\n') + 1) || null;
}

function ordinalOf(line: string | null): number | null {
  if (!line) return null;
  try {
    return numberValue(JSON.parse(line)?.ordinal);
  } catch {
    return null;
  }
}

/** Each recorded offset must end a whole record whose ordinal matches the segment's. */
function validateChain(links: readonly ChainLink[]): string | null {
  for (let index = 1; index < links.length; index += 1) {
    const base = links[index].header.base!;
    const parent = links[index - 1];
    try {
      if (base.endByteOffset < parent.header.metaBytes || base.endByteOffset > parent.size()) return 'offset_out_of_range';
      if (base.endByteOffset === parent.header.metaBytes) continue;
      const boundary: Buffer[] = [];
      parent.readRange(base.endByteOffset - 1, base.endByteOffset, (chunk) => boundary.push(chunk));
      if (boundary[0]?.[0] !== 0x0a) return 'offset_not_boundary';
      const end = base.endOrdinalExclusive;
      const lastOrdinal = ordinalOf(lastLineBefore(parent, base.endByteOffset));
      if (end !== null && lastOrdinal !== null && lastOrdinal !== end - 1) return 'ordinal_mismatch';
      const metaOrdinal = links[index].header.metaOrdinal;
      if (end !== null && metaOrdinal !== null && metaOrdinal !== end) return 'ordinal_mismatch';
    } catch {
      return 'link_unreadable';
    }
  }
  return null;
}

interface MaterializedState {
  readonly chainKey: string;
  readonly headCopied: number;
  readonly outRevision: string;
}

interface PersistedMaterializedState extends MaterializedState {
  readonly version: 1;
}

declare global {
  // Next route entry points can load separate copies of this module. They must
  // share one record of each effective file, or they rebuild it over each other
  // and its revision never settles.
  // eslint-disable-next-line no-var
  var __cortexCodexEffectiveHistory: Map<string, MaterializedState> | undefined;
}

const materialized = globalThis.__cortexCodexEffectiveHistory || new Map<string, MaterializedState>();
globalThis.__cortexCodexEffectiveHistory = materialized;
const materializeWait = new Int32Array(new SharedArrayBuffer(4));

function materializedStatePath(outPath: string): string {
  return `${outPath}.state.json`;
}

function materializedLockPath(outPath: string): string {
  return `${outPath}.lock`;
}

function persistedMaterializedState(outPath: string, outStat: fs.Stats | null): MaterializedState | null {
  if (!outStat) return null;
  try {
    const value = JSON.parse(fs.readFileSync(materializedStatePath(outPath), 'utf8')) as Partial<PersistedMaterializedState>;
    if (value.version !== 1 || typeof value.chainKey !== 'string' || !/^[a-f0-9]{64}$/.test(value.chainKey)
      || !Number.isSafeInteger(value.headCopied) || (value.headCopied ?? -1) < 0
      || typeof value.outRevision !== 'string' || value.outRevision !== statRevision(outStat)) return null;
    return { chainKey: value.chainKey, headCopied: value.headCopied!, outRevision: value.outRevision };
  } catch {
    return null;
  }
}

function rememberMaterializedState(outPath: string, state: MaterializedState): void {
  materialized.set(outPath, state);
  try {
    fs.writeFileSync(materializedStatePath(outPath), JSON.stringify({ version: 1, ...state } satisfies PersistedMaterializedState), {
      encoding: 'utf8', mode: 0o600,
    });
  } catch {
    // The in-process cache still prevents repeat work. Another process may
    // rebuild once, but a sidecar failure must not hide the session history.
  }
}

function acquireMaterializeLock(outPath: string): number | null {
  const lockPath = materializedLockPath(outPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      return fs.openSync(lockPath, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null;
      try {
        if (Date.now() - fs.statSync(lockPath).mtimeMs > 60_000) fs.rmSync(lockPath, { force: true });
      } catch { /* another materializer released it */ }
      Atomics.wait(materializeWait, 0, 0, 25);
    }
  }
  return null;
}

function releaseMaterializeLock(outPath: string, fd: number): void {
  try { fs.closeSync(fd); } catch { /* ignore */ }
  try { fs.rmSync(materializedLockPath(outPath), { force: true }); } catch { /* ignore */ }
}

/** Identity of every link, except that a plain head may grow by appends. */
function chainKey(links: readonly ChainLink[]): string {
  const identity = links.map((link, index) => {
    const growingHead = index === links.length - 1 && !link.filePath.endsWith('.zst');
    const identity = growingHead ? [link.filePath, link.stat.dev, link.stat.ino].join(':') : `${link.filePath}:${link.revision}`;
    return `${identity}@${link.header.base?.endByteOffset ?? ''}`;
  }).join('|');
  return createHash('sha256').update(identity, 'utf8').digest('hex');
}

function writeAll(fd: number, chunk: Buffer): void {
  let written = 0;
  while (written < chunk.length) written += fs.writeSync(fd, chunk, written, chunk.length - written);
}

export type MaterializeResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/**
 * Keep `outPath` equal to the chain's effective history: the head's
 * session_meta (so the thread's own id and cwd win), then each link's records
 * up to the next link's recorded offset, then the head's records. A growing
 * plain head is appended incrementally; any other change revalidates and
 * rebuilds the file atomically.
 */
export function materializeRolloutHistory(chain: Extract<RolloutHistoryChain, { ok: true }>, outPath: string): MaterializeResult {
  const { links } = chain;
  const head = links[links.length - 1];
  const key = chainKey(links);
  let outStat: fs.Stats | null = null;
  try { outStat = fs.statSync(outPath); } catch { /* rebuilt below */ }
  let previous = materialized.get(outPath) || persistedMaterializedState(outPath, outStat);
  let current = !!previous && !!outStat && previous.chainKey === key && previous.outRevision === statRevision(outStat);
  // The key pins a compressed head's whole revision, so a match is up to date.
  if (current && head.filePath.endsWith('.zst')) return { ok: true };
  if (current && head.stat.size === previous!.headCopied) return { ok: true };

  const lockFd = acquireMaterializeLock(outPath);
  if (lockFd === null) return { ok: false, reason: 'materialize_busy' };
  try {
    // A different renderer/server process may have completed the same work
    // while this caller waited. Re-read the persisted authority under lock.
    try { outStat = fs.statSync(outPath); } catch { outStat = null; }
    previous = materialized.get(outPath) || persistedMaterializedState(outPath, outStat);
    current = !!previous && !!outStat && previous.chainKey === key && previous.outRevision === statRevision(outStat);
    if (current && head.filePath.endsWith('.zst')) return { ok: true };
    if (current && head.stat.size >= previous!.headCopied) {
      if (head.stat.size === previous!.headCopied) return { ok: true };
      const fd = fs.openSync(outPath, 'a');
      try {
        head.readRange(previous!.headCopied, head.stat.size, (chunk) => writeAll(fd, chunk));
      } finally {
        fs.closeSync(fd);
      }
      fs.utimesSync(outPath, head.stat.atime, head.stat.mtime);
      rememberMaterializedState(outPath, { chainKey: key, headCopied: head.stat.size, outRevision: statRevision(fs.statSync(outPath)) });
      return { ok: true };
    }

    const invalid = validateChain(links);
    if (invalid) return { ok: false, reason: invalid };
    fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });
    const tmpPath = `${outPath}.${randomUUID()}.tmp`;
    let headCopied = 0;
    try {
      const fd = fs.openSync(tmpPath, 'wx', 0o600);
      try {
        head.readRange(0, head.header.metaBytes, (chunk) => writeAll(fd, chunk));
        links.forEach((link, index) => {
          const next = links[index + 1];
          const end = next ? next.header.base!.endByteOffset : link.size();
          link.readRange(link.header.metaBytes, end, (chunk) => writeAll(fd, chunk));
          if (!next) headCopied = end;
        });
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, outPath);
    } catch {
      return { ok: false, reason: 'link_unreadable' };
    } finally {
      fs.rmSync(tmpPath, { force: true });
    }
    // Lifecycle leases read the effective file's mtime; it is the head's.
    fs.utimesSync(outPath, head.stat.atime, head.stat.mtime);
    rememberMaterializedState(outPath, { chainKey: key, headCopied, outRevision: statRevision(fs.statSync(outPath)) });
    return { ok: true };
  } finally {
    releaseMaterializeLock(outPath, lockFd);
  }
}

export function forgetMaterializedRolloutHistory(outPath: string): void {
  materialized.delete(outPath);
  fs.rmSync(outPath, { force: true });
  fs.rmSync(materializedStatePath(outPath), { force: true });
  fs.rmSync(materializedLockPath(outPath), { force: true });
}

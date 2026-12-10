import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { normalizeSessionCwd } from '@/lib/session-metadata/path';
import { CODEX_SESSIONS_DIR, LOCAL_CODEX_HOME, META_CODEX_HOME } from '@/lib/paths';
import { isChatLockSessionProtected } from '@/lib/chat-lock/filter';
import type { EngineKind } from './types';
import { fillBlankCodexThreadNames, type CodexThreadNameRepair } from './codex-thread-name-repair';

/**
 * Codex keeps its own thread index in `<codex home>/state_<n>.sqlite`, and the
 * `threads.name` column holds the short name its app-server generates and its
 * own UI displays. Renames are also logged to `session_index.jsonl`, which
 * wins when the two disagree (see `readSessionIndexNames`). Rollout files carry no title field at all, so this is the
 * only place a session's real name exists — including for sessions whose
 * rollout holds no usable user message.
 *
 * It is a supplement, not a replacement: the Codex desktop app names its own
 * chats, and Cortex names a new Codex chat after its first turn
 * (codex-thread-title.ts), but older or failed sessions leave it null. Callers
 * must keep their rollout-derived title as the fallback.
 *
 * This is provider-owned internal state — a versioned filename, an unversioned
 * schema, and no compatibility guarantee — so it is read read-only and every
 * failure is silent. The single exception, filling a blank `threads.name` the
 * rename log knows, lives in codex-thread-name-repair.ts.
 */

const MAX_NAMED_THREADS = 20_000;
const STATE_DB = /^state_(\d+)\.sqlite$/;
const FAILED_READ_RETRY_MS = 2_000;
const execRuntimeFileSync = process.getBuiltinModule('node:child_process').execFileSync;

interface ThreadNameCacheEntry {
  at: number;
  signature: string;
  names: Map<string, string>;
  verified: boolean;
  retryAt: number;
}

const cache = new Map<string, ThreadNameCacheEntry>();

export interface CodexThreadMetadata {
  readonly name: string | null;
  readonly cwd: string | null;
  readonly updatedAtMs: number;
}

interface ThreadMetadataCacheEntry {
  signature: string;
  value: Map<string, CodexThreadMetadata>;
  verified: boolean;
  retryAt: number;
}

const metadataCache = new Map<string, ThreadMetadataCacheEntry>();

let DatabaseSync: any;
let databaseReadOnlyOption = 'readOnly';

function loadDatabaseSync(): any {
  if (DatabaseSync !== undefined) return DatabaseSync;
  const bunRuntime = Boolean((process.versions as { bun?: string }).bun);
  if (bunRuntime) {
    try {
      // Bun also resolves `node:sqlite`, but its native database implementation
      // and read-only option are `bun:sqlite` / `readonly`. Prefer that exact
      // pair so a verifier or packaged Bun process never needs a child `node`.
      const getBuiltinModule = (process as unknown as {
        getBuiltinModule?: (id: string) => { Database?: any } | undefined;
      }).getBuiltinModule;
      DatabaseSync = getBuiltinModule?.('bun:' + 'sqlite')?.Database;
      if (!DatabaseSync) throw new Error('bun:sqlite is unavailable.');
      databaseReadOnlyOption = 'readonly';
      return DatabaseSync;
    } catch { /* Fall through to the Node-compatible adapter. */ }
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    DatabaseSync = (eval('require') as typeof require)('node:' + 'sqlite').DatabaseSync;
  } catch {
    DatabaseSync = null;
  }
  return DatabaseSync;
}

function readWithNodeProcess<T extends Record<string, unknown>>(dbPath: string, query: string): T[] | null {
  const source = "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1],{readOnly:true});try{process.stdout.write(JSON.stringify(d.prepare(process.argv[2]).all()))}finally{d.close()}";
  try {
    const out = execRuntimeFileSync('node', ['-e', source, dbPath, query], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const rows = JSON.parse(out || '[]');
    return Array.isArray(rows) ? rows as T[] : null;
  } catch {
    return null;
  }
}

function providerForHome(codexHome: string): EngineKind | null {
  const resolved = path.resolve(codexHome);
  if (resolved === path.resolve(path.dirname(CODEX_SESSIONS_DIR))) return 'codex';
  if (resolved === path.resolve(META_CODEX_HOME)) return 'meta';
  if (resolved === path.resolve(LOCAL_CODEX_HOME)) return 'local';
  return null;
}

function visibleInCortex(codexHome: string, sessionId: string): boolean {
  const provider = providerForHome(codexHome);
  return !provider || !isChatLockSessionProtected(provider, sessionId);
}

/** The newest `state_<n>.sqlite` in a Codex home, or null when none exists. */
function stateDatabasePath(codexHome: string): string | null {
  let best: { version: number; file: string } | null = null;
  let entries: string[];
  try {
    entries = fs.readdirSync(codexHome);
  } catch {
    return null;
  }
  for (const entry of entries) {
    const version = Number(STATE_DB.exec(entry)?.[1]);
    if (!Number.isFinite(version)) continue;
    if (!best || version > best.version) best = { version, file: entry };
  }
  return best ? path.join(codexHome, best.file) : null;
}

function stateDatabaseSignature(codexHome: string, dbPath: string | null): string {
  const statSignature = (filePath: string | null) => {
    if (!filePath) return 'missing';
    try {
      const stat = fs.statSync(filePath);
      return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    } catch {
      return 'missing';
    }
  };
  return [
    codexHome,
    statSignature(dbPath),
    statSignature(dbPath ? dbPath + '-wal' : null),
    // SQLite touches the shared-memory coordination file during ordinary
    // read-only queries. Including it here invalidates this cache from its own
    // read and turns every conditional GET into another title-index query.
    // The DB and WAL are the durable content authorities; a writer changes one
    // of those before a new title can be observed.
  ].join('|');
}

const SESSION_INDEX = 'session_index.jsonl';
const MAX_SESSION_INDEX_BYTES = 64 * 1024 * 1024;

function sessionIndexSignature(codexHome: string): string {
  try {
    const stat = fs.statSync(path.join(codexHome, SESSION_INDEX));
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':');
  } catch {
    return 'missing';
  }
}

/**
 * Thread names from `<codex home>/session_index.jsonl`, the append-only name
 * log `thread/name/set` writes (one `{id, thread_name, updated_at}` line per
 * rename; the last line for an id wins). Codex does not always mirror a rename
 * into `threads.name` — a thread held open by a long-lived app-server can keep
 * that column empty or stale — so this log is the authority when it names a
 * thread. Unreadable or malformed input yields no names.
 */
function readSessionIndexNames(codexHome: string): Map<string, string> {
  const names = new Map<string, string>();
  let text: string;
  try {
    const filePath = path.join(codexHome, SESSION_INDEX);
    if (fs.statSync(filePath).size > MAX_SESSION_INDEX_BYTES) return names;
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return names;
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
      const id = typeof entry.id === 'string' ? entry.id : '';
      const name = typeof entry.thread_name === 'string' ? entry.thread_name.trim() : '';
      if (!id || !name || !visibleInCortex(codexHome, id)) continue;
      names.delete(id);
      names.set(id, name);
    } catch { /* A torn trailing line is skipped. */ }
  }
  return names;
}

const QUERY =
  `select id, name from threads where name is not null and name <> '' limit ${MAX_NAMED_THREADS}`;

function readWithSqliteCli(dbPath: string): Array<{ id: unknown; name: unknown }> | null {
  try {
    const out = execFileSync('sqlite3', ['-readonly', '-json', dbPath, QUERY], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const rows = JSON.parse(out || '[]');
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

function readWithNodeSqlite(dbPath: string): Array<{ id: unknown; name: unknown }> | null {
  if (!loadDatabaseSync()) return readWithNodeProcess<{ id: unknown; name: unknown }>(dbPath, QUERY);

  let db: any;
  try {
    db = new DatabaseSync(dbPath, { [databaseReadOnlyOption]: true });
    return db.prepare(QUERY).all();
  } catch {
    return readWithNodeProcess<{ id: unknown; name: unknown }>(dbPath, QUERY);
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

const METADATA_QUERY = `select id, name, cwd, coalesce(updated_at_ms, updated_at * 1000, 0) as updated_at_ms from threads limit ${MAX_NAMED_THREADS}`;

function readMetadataWithSqliteCli(dbPath: string): Array<Record<string, unknown>> | null {
  try {
    const out = execFileSync('sqlite3', ['-readonly', '-json', dbPath, METADATA_QUERY], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const rows = JSON.parse(out || '[]');
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

function readMetadataWithNodeSqlite(dbPath: string): Array<Record<string, unknown>> | null {
  if (!loadDatabaseSync()) return readWithNodeProcess<Record<string, unknown>>(dbPath, METADATA_QUERY);
  let db: any;
  try {
    db = new DatabaseSync(dbPath, { [databaseReadOnlyOption]: true });
    return db.prepare(METADATA_QUERY).all();
  } catch {
    return readWithNodeProcess<Record<string, unknown>>(dbPath, METADATA_QUERY);
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

/** Bounded provider-owned metadata index used when a rollout header is compressed or incomplete. */
export function codexThreadMetadata(codexHome: string): Map<string, CodexThreadMetadata> {
  const dbPath = stateDatabasePath(codexHome);
  const signature = `${stateDatabaseSignature(codexHome, dbPath)}|${sessionIndexSignature(codexHome)}`;
  const now = Date.now();
  const cached = metadataCache.get(codexHome);
  if (cached && cached.signature === signature && (cached.verified || now < cached.retryAt)) return cached.value;
  const value = new Map<string, CodexThreadMetadata>();
  let verified = true;
  if (dbPath) {
    const rows = readMetadataWithSqliteCli(dbPath) ?? readMetadataWithNodeSqlite(dbPath);
    if (rows === null) {
      verified = false;
      for (const [id, metadata] of cached?.value || []) value.set(id, metadata);
      if (!value.size) {
        for (const [id, name] of codexThreadNames(codexHome)) value.set(id, { name, cwd: null, updatedAtMs: 0 });
      }
    } else {
      for (const row of rows) {
        const id = typeof row.id === 'string' ? row.id : '';
        if (!id || !visibleInCortex(codexHome, id)) continue;
        const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : null;
        const cwd = normalizeSessionCwd(row.cwd);
        const updatedAtMs = Number(row.updated_at_ms);
        value.set(id, { name, cwd, updatedAtMs: Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? updatedAtMs : 0 });
      }
    }
  }
  const blanks: CodexThreadNameRepair[] = [];
  for (const [id, name] of readSessionIndexNames(codexHome)) {
    const metadata = value.get(id);
    if (!metadata || metadata.name === name) continue;
    if (verified && metadata.name === null) blanks.push({ id, name });
    value.set(id, { ...metadata, name });
  }
  metadataCache.set(codexHome, { signature, value, verified, retryAt: verified ? 0 : now + FAILED_READ_RETRY_MS });
  if (dbPath && blanks.length) scheduleBlankNameRepair(dbPath, blanks);
  return value;
}

/** Threads already handed to a repair in this process, so a failing write is not retried on every read. */
const repairAttempted = new Set<string>();

function scheduleBlankNameRepair(dbPath: string, blanks: readonly CodexThreadNameRepair[]): void {
  const fresh = blanks.filter((repair) => !repairAttempted.has(`${dbPath}\0${repair.id}\0${repair.name}`));
  if (!fresh.length) return;
  for (const repair of fresh) repairAttempted.add(`${dbPath}\0${repair.id}\0${repair.name}`);
  // Off the read path: a busy database must not stall a catalog scan.
  const timer = setTimeout(() => { fillBlankCodexThreadNames(dbPath, fresh); }, 0);
  timer.unref?.();
}

/**
 * After a rename, make sure Codex's thread index carries the name too: fill
 * `threads.name` when Codex left it blank. Never replaces an existing name.
 */
export function fillBlankCodexThreadName(codexHome: string, threadId: string, name: string): void {
  const dbPath = stateDatabasePath(codexHome);
  if (dbPath) fillBlankCodexThreadNames(dbPath, [{ id: threadId, name }]);
}

export function codexThreadMetadataVerified(codexHome: string): boolean {
  codexThreadMetadata(codexHome);
  return metadataCache.get(codexHome)?.verified === true;
}

/**
 * Session id → Codex-generated thread name for one Codex home. Returns an empty
 * map whenever the index is missing, unreadable, or on a schema this cannot
 * query — every caller treats that as "no name known".
 */
export function codexThreadNames(codexHome: string): Map<string, string> {
  const cached = cache.get(codexHome);
  const dbPath = stateDatabasePath(codexHome);
  const signature = `${stateDatabaseSignature(codexHome, dbPath)}|${sessionIndexSignature(codexHome)}`;
  const now = Date.now();
  if (cached && cached.signature === signature && (cached.verified || now < cached.retryAt)) {
    cached.at = now;
    return cached.names;
  }

  const names = new Map<string, string>();
  let verified = true;
  if (dbPath) {
    const rows = readWithSqliteCli(dbPath) ?? readWithNodeSqlite(dbPath);
    if (rows === null) {
      verified = false;
      for (const [id, name] of cached?.names || []) names.set(id, name);
    } else {
      for (const row of rows) {
        const id = typeof row.id === 'string' ? row.id : '';
        const name = typeof row.name === 'string' ? row.name.trim() : '';
        if (id && name && visibleInCortex(codexHome, id)) names.set(id, name);
      }
    }
  }
  for (const [id, name] of readSessionIndexNames(codexHome)) names.set(id, name);

  cache.set(codexHome, {
    at: now,
    signature,
    names,
    verified,
    retryAt: verified ? 0 : now + FAILED_READ_RETRY_MS,
  });
  return names;
}

/** True only when the current DB signature was read successfully or no DB exists. */
export function codexThreadNamesVerified(codexHome: string): boolean {
  codexThreadNames(codexHome);
  return cache.get(codexHome)?.verified === true;
}

export function invalidateCodexThreadNames(): void {
  cache.clear();
  metadataCache.clear();
}

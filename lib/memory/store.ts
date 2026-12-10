import fs from 'fs';
import path from 'path';
import {
  MEMORY_CONFLICT_LOG_FILE,
  MEMORY_DIR,
  MEMORY_GLOBAL_FILE,
  MEMORY_PROJECTS_DIR,
} from '../paths';
import { effectiveStatus, reconcile, shouldRetire, type ScoreOptions } from './score';
import {
  MEMORY_KINDS,
  MEMORY_STORE_VERSION,
  type MemoryCandidate,
  type MemoryConflictEntry,
  type MemoryRecord,
  type MemoryScope,
  type MemorySource,
  type MemoryStoreFile,
} from './types';
import { isChatLockSessionProtected } from '@/lib/chat-lock/filter';

/**
 * Persistence for long-term memory: one JSON file per scope, plus an append-only
 * conflict log.
 *
 * Writes are serialized through an in-process mutex for the same reason
 * lib/knowledge-graph/lock.ts uses one — every writer lives inside a single Node
 * process (the Next server, or Electron main's embedded server), so a plain
 * queue is enough and no file-locking dependency is needed.
 */

const MAX_RECORDS_PER_SCOPE = 300;

let locked = false;
const queue: Array<() => void> = [];

export async function withMemoryLock<T>(fn: () => Promise<T>): Promise<T> {
  if (locked) await new Promise<void>((resolve) => queue.push(resolve));
  locked = true;
  try {
    return await fn();
  } finally {
    locked = false;
    queue.shift()?.();
  }
}

export function memoryScopeFile(scope: MemoryScope, projectSlug?: string): string {
  if (scope === 'global' || !projectSlug) return MEMORY_GLOBAL_FILE;
  return path.join(MEMORY_PROJECTS_DIR, `${safeSlug(projectSlug)}.json`);
}

export function loadScope(scope: MemoryScope, projectSlug?: string): MemoryStoreFile {
  const file = memoryScopeFile(scope, projectSlug);
  const empty: MemoryStoreFile = {
    version: MEMORY_STORE_VERSION,
    scope,
    projectSlug: scope === 'project' ? projectSlug : undefined,
    updatedAt: 0,
    records: [],
  };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || !Array.isArray(parsed.records)) return empty;
    return { ...empty, ...parsed, records: parsed.records.filter(isRecord) };
  } catch {
    return empty;
  }
}

export function saveScope(store: MemoryStoreFile): void {
  const file = memoryScopeFile(store.scope, store.projectSlug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...store, updatedAt: Date.now() }, null, 2));
  fs.renameSync(tmp, file); // atomic: a crash mid-write can never truncate the store
}

/**
 * Every record visible to a session: the project's own scope plus the global
 * scope. Project records come first so a project-specific belief outranks a
 * general one at equal relevance.
 */
export function loadVisibleRecords(projectSlug?: string): MemoryRecord[] {
  const project = projectSlug ? loadScope('project', projectSlug).records : [];
  return [...project, ...loadScope('global').records]
    .filter((record) => !record.sources.some((source) => isChatLockSessionProtected(source.providerKind, source.sessionId)));
}

/** Privacy boundary for encrypted chat lock. A record touched by any protected
 * source is removed as a whole; retaining its prose with the source pointer
 * stripped would still leak the locked conversation. */
export async function removeMemoryRecordsForSessions(targets: readonly { providerKind: import('../engines/types').EngineKind; sessionId: string }[]): Promise<void> {
  const keys = new Set(targets.map((target) => `${target.providerKind}\0${target.sessionId}`));
  await withMemoryLock(async () => {
    const scopes: Array<{ scope: MemoryScope; projectSlug?: string }> = [{ scope: 'global' }];
    let projectFiles: string[] = [];
    try { projectFiles = fs.readdirSync(MEMORY_PROJECTS_DIR).filter((name) => name.endsWith('.json')); } catch {}
    for (const name of projectFiles) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(MEMORY_PROJECTS_DIR, name), 'utf8'));
        if (typeof parsed.projectSlug === 'string' && parsed.projectSlug) scopes.push({ scope: 'project', projectSlug: parsed.projectSlug });
      } catch { /* Corrupt stores already read as empty. */ }
    }
    for (const scope of scopes) {
      const store = loadScope(scope.scope, scope.projectSlug);
      const records = store.records.filter((record) => !record.sources.some((source) => keys.has(`${source.providerKind}\0${source.sessionId}`)));
      if (records.length !== store.records.length) saveScope({ ...store, records });
    }
    // Conflict rows carry claims but no source identity, so they cannot be
    // selectively proven unrelated. Clear the bounded audit log conservatively.
    try { fs.writeFileSync(MEMORY_CONFLICT_LOG_FILE, '', { mode: 0o600 }); } catch {}
  });
}

export interface ApplyResult {
  written: number;
  reinforced: number;
  conflicts: MemoryConflictEntry[];
}

/**
 * Fold a batch of extracted candidates into the right scopes. Global and
 * project candidates are grouped so each scope file is rewritten once.
 */
export async function applyCandidates(
  candidates: MemoryCandidate[],
  source: MemorySource,
  projectSlug: string | undefined,
  options: ScoreOptions = {},
): Promise<ApplyResult> {
  const result: ApplyResult = { written: 0, reinforced: 0, conflicts: [] };
  if (!candidates.length) return result;

  await withMemoryLock(async () => {
    for (const scope of ['project', 'global'] as const) {
      const batch = candidates.filter((candidate) => candidate.scope === scope);
      if (!batch.length) continue;
      if (scope === 'project' && !projectSlug) continue;

      const store = loadScope(scope, projectSlug);
      let records = store.records;
      for (const candidate of batch) {
        const outcome = reconcile(records, candidate, source, projectSlug, options);
        records = outcome.records;
        if (outcome.reinforced) result.reinforced += 1;
        else result.written += 1;
        if (outcome.conflict) result.conflicts.push(outcome.conflict);
      }
      saveScope({ ...store, records: compact(records, options) });
    }
  });

  for (const conflict of result.conflicts) appendConflict(conflict);
  return result;
}

/**
 * Record that these ids were actually injected into a turn. Recall counts are
 * what keep a genuinely useful belief alive against the decay curve, so this
 * must run for every injection — but it is best-effort and never blocks a turn.
 */
export async function markRecalled(ids: string[], projectSlug: string | undefined, now = Date.now()): Promise<void> {
  if (!ids.length) return;
  const wanted = new Set(ids);
  await withMemoryLock(async () => {
    for (const scope of ['project', 'global'] as const) {
      if (scope === 'project' && !projectSlug) continue;
      const store = loadScope(scope, projectSlug);
      let touched = false;
      const records = store.records.map((record) => {
        if (!wanted.has(record.id)) return record;
        touched = true;
        return { ...record, lastRecalledAt: now, recallCount: record.recallCount + 1 };
      });
      if (touched) saveScope({ ...store, records });
    }
  });
}

/** Patch one record by id, searching the project scope then the global scope. */
export async function updateRecord(
  id: string,
  patch: Partial<Pick<MemoryRecord, 'status' | 'claim' | 'why' | 'importance' | 'volatility' | 'confidence'>>,
  projectSlug?: string,
): Promise<MemoryRecord | null> {
  let updated: MemoryRecord | null = null;
  await withMemoryLock(async () => {
    for (const scope of ['project', 'global'] as const) {
      if (updated) break;
      if (scope === 'project' && !projectSlug) continue;
      const store = loadScope(scope, projectSlug);
      const index = store.records.findIndex((record) => record.id === id);
      if (index < 0) continue;
      const next = { ...store.records[index], ...patch, updatedAt: Date.now() };
      const records = [...store.records];
      records[index] = next;
      saveScope({ ...store, records });
      updated = next;
    }
  });
  return updated;
}

export function readConflicts(limit = 100): MemoryConflictEntry[] {
  try {
    return fs.readFileSync(MEMORY_CONFLICT_LOG_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as MemoryConflictEntry];
        } catch {
          return [];
        }
      })
      .reverse();
  } catch {
    return [];
  }
}

function appendConflict(entry: MemoryConflictEntry): void {
  try {
    fs.mkdirSync(MEMORY_DIR, { recursive: true });
    fs.appendFileSync(MEMORY_CONFLICT_LOG_FILE, `${JSON.stringify(entry)}\n`);
  } catch {
    /* the store itself already holds the supersede pointers; the log is for the UI */
  }
}

/**
 * Opportunistic compaction, run after a write rather than on a timer. Decayed
 * records are marked `retired` (not deleted) so the audit trail survives, and
 * only once a scope is genuinely large do retired rows get dropped — oldest
 * first, superseded history kept as long as it fits.
 */
function compact(records: MemoryRecord[], options: ScoreOptions = {}): MemoryRecord[] {
  const marked = records.map((record) => {
    const status = effectiveStatus(record, options);
    if (shouldRetire(record, options) && record.status !== 'retired') {
      return { ...record, status: 'retired' as const };
    }
    return status === record.status ? record : { ...record, status };
  });

  if (marked.length <= MAX_RECORDS_PER_SCOPE) return marked;

  const live = marked.filter((record) => record.status === 'active' || record.status === 'needs_recheck');
  const history = marked
    .filter((record) => record.status === 'superseded' || record.status === 'retired')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(0, MAX_RECORDS_PER_SCOPE - live.length));
  return [...live, ...history];
}

function safeSlug(slug: string): string {
  return slug.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180) || 'unknown';
}

function isRecord(value: unknown): value is MemoryRecord {
  const record = value as MemoryRecord | null;
  return Boolean(
    record
    && typeof record.id === 'string'
    && typeof record.claim === 'string'
    && typeof record.subject === 'string'
    && MEMORY_KINDS.includes(record.kind),
  );
}

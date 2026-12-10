import { getEngine } from '../engines';
import type { EngineKind } from '../engines/types';
import { loadSettings } from '../settings';
import { extractMemoryCandidates } from './extractor';
import { applyCandidates, loadVisibleRecords, markRecalled, readConflicts, updateRecord } from './store';
import { effectiveStatus, isRecallable, retention, staleness } from './score';
import type { MemoryCandidate, MemoryRecord, MemorySource } from './types';

/**
 * Public surface for long-term memory. API routes, the goal loop and the recall
 * injector import only this module.
 */

export { recallBlock, recallMemory, type RecallResult } from './recall';
export { memoryContextForTurn } from './recall';
export { loadVisibleRecords, markRecalled, readConflicts, updateRecord } from './store';
export { effectiveStatus, isRecallable, retention, staleness } from './score';
export type { MemoryRecord, MemoryCandidate, MemoryKind, MemoryStatus } from './types';

// ── Per-session debounce ───────────────────────────────────────────────────
//
// Extraction is a real, billable CLI call. Running it after every turn would
// roughly double the number of model invocations a conversation costs, for
// almost no gain — beliefs do not usually change turn to turn. So a session
// accumulates turns and extracts once per window: whichever of "enough turns"
// or "gone quiet" happens first.

const MIN_TURNS_PER_EXTRACT = 3;
const IDLE_FLUSH_MS = 90_000;
/** How many trailing messages the extractor sees — a window's worth of turns. */
const MESSAGE_WINDOW = 12;

interface PendingSession {
  params: RecordTurnMemoryParams;
  turns: number;
  timer: NodeJS.Timeout | null;
  running: boolean;
}

const pending = new Map<string, PendingSession>();

export interface RecordTurnMemoryParams {
  providerKind: EngineKind;
  slug: string;
  sessionId: string;
  mtime: number;
}

/**
 * Fire-and-forget hook, called from lib/goal-loop.ts right after a turn
 * completes — alongside recordChatTurn, which feeds the knowledge graph. This
 * one feeds the belief store. Returns immediately; the extraction itself runs
 * on the debounce.
 */
export function recordTurnMemory(params: RecordTurnMemoryParams): void {
  const settings = loadSettings();
  if (!settings.memory.enabled || !settings.memory.autoExtract) return;

  const key = sessionKey(params);
  const entry = pending.get(key) || { params, turns: 0, timer: null, running: false };
  entry.params = params;
  entry.turns += 1;
  pending.set(key, entry);

  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { void flush(key); }, IDLE_FLUSH_MS);
  entry.timer.unref?.();

  if (entry.turns >= MIN_TURNS_PER_EXTRACT) void flush(key);
}

/** Run any pending extraction for a session immediately (used by tests and shutdown). */
export async function flushTurnMemory(params: RecordTurnMemoryParams): Promise<void> {
  await flush(sessionKey(params));
}

async function flush(key: string): Promise<void> {
  const entry = pending.get(key);
  if (!entry || entry.running || entry.turns === 0) return;

  entry.running = true;
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  entry.turns = 0;

  try {
    await extractAndStore(entry.params);
  } catch {
    // Extraction is best-effort. A failure here must never be observable in
    // the chat that triggered it.
  } finally {
    entry.running = false;
    if (entry.turns === 0) pending.delete(key);
  }
}

async function extractAndStore(params: RecordTurnMemoryParams): Promise<void> {
  const engine = getEngine(params.providerKind);
  let conversation;
  try {
    conversation = engine.readSession(params.slug, params.sessionId);
  } catch {
    return; // transcript not readable — nothing to learn from
  }

  const candidates = await extractMemoryCandidates({
    providerKind: params.providerKind,
    conversation,
    messageWindow: MESSAGE_WINDOW,
  });
  if (!candidates.length) return;

  const source: MemorySource = {
    providerKind: params.providerKind,
    slug: params.slug,
    sessionId: params.sessionId,
    timestamp: params.mtime || Date.now(),
  };
  await applyCandidates(candidates, source, params.slug);
}

/**
 * Write one belief directly, bypassing extraction — the path behind the
 * `memory_write` tool and the "remember this" API. Goes through the same
 * reconciliation as extracted candidates, so an explicit write still flags a
 * contradiction rather than silently replacing what was there.
 */
export async function writeMemory(
  candidate: MemoryCandidate,
  source: MemorySource,
  projectSlug: string | undefined,
): Promise<ReturnType<typeof applyCandidates>> {
  return applyCandidates([candidate], source, projectSlug);
}

/** Explicitly retire a belief. Never deletes: the record stays for audit. */
export async function forgetMemory(id: string, projectSlug?: string): Promise<MemoryRecord | null> {
  return updateRecord(id, { status: 'retired' }, projectSlug);
}

/** Everything a session can see, decorated with the scores the UI renders. */
export function listMemory(projectSlug?: string, now = Date.now()) {
  return loadVisibleRecords(projectSlug).map((record) => ({
    ...record,
    status: effectiveStatus(record, { now }),
    retention: retention(record, { now }),
    staleness: staleness(record, { now }),
    recallable: isRecallable(record, { now }),
  }));
}

function sessionKey(params: RecordTurnMemoryParams): string {
  return `${params.providerKind}:${params.slug}/${params.sessionId}`;
}

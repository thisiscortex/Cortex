import { loadSettings } from '../settings';
import { effectiveStatus, isRecallable, lexicalScore, retention, tokenize } from './score';
import { loadVisibleRecords, markRecalled } from './store';
import type { MemoryRecord } from './types';

/**
 * The read side: pick the few beliefs worth spending context on for this turn,
 * and render them as a bounded, clearly-labelled block.
 *
 * Two properties matter more than recall quality here:
 *   1. It is bounded. An unbounded memory block silently eats the context
 *      window the user is paying for, and gets worse as the store grows.
 *   2. It is honest about confidence. A belief past its recheck window is still
 *      shown, but marked unverified, so the model confirms instead of asserting.
 */

const DEFAULT_LIMIT = 10;
/** Rough character ceiling for the rendered block (~1200 tokens). */
const MAX_BLOCK_CHARS = 4000;
/** Below this relevance a record is only included if nothing better exists. */
const RELEVANCE_FLOOR = 0.08;

export interface RecallResult {
  records: MemoryRecord[];
  block: string;
}

export interface RecallOptions {
  projectSlug?: string;
  query: string;
  limit?: number;
  now?: number;
  halfLifeDays?: number;
}

/**
 * Score = relevance × retention, with a floor so that hard constraints and
 * stated preferences ride along even when the current message does not mention
 * them — "never create branches" has to be present on the turn where the model
 * would otherwise create a branch, and that turn will not say the word
 * "branch".
 */
export function recallMemory(options: RecallOptions): RecallResult {
  const now = options.now ?? Date.now();
  const limit = options.limit ?? DEFAULT_LIMIT;
  const scoreOptions = { now, halfLifeDays: options.halfLifeDays };
  const queryTokens = new Set(tokenize(options.query));

  const scored = loadVisibleRecords(options.projectSlug)
    .filter((record) => isRecallable(record, scoreOptions))
    .map((record) => {
      const relevance = lexicalScore(queryTokens, record);
      const alwaysOn = record.kind === 'constraint' || record.kind === 'preference';
      const effective = alwaysOn ? Math.max(relevance, 0.5) : relevance;
      return {
        record,
        // Project-scoped beliefs edge out global ones at equal standing.
        score: effective * retention(record, scoreOptions) * (record.scope === 'project' ? 1.1 : 1),
      };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const strong = scored.filter((entry) => entry.score >= RELEVANCE_FLOOR);
  const chosen = (strong.length ? strong : scored).slice(0, limit).map((entry) => entry.record);

  return { records: chosen, block: renderBlock(chosen, now) };
}

/**
 * Recall and mark the chosen records as used, in one call. The bookkeeping is
 * deliberately not awaited: recall sits on the hot path of every turn, and a
 * slow disk must not add latency to the user's message.
 */
export function recallBlock(options: RecallOptions): string {
  const result = recallMemory(options);
  if (result.records.length) {
    void markRecalled(result.records.map((record) => record.id), options.projectSlug, options.now).catch(() => {});
  }
  return result.block;
}

/**
 * The one call session routes make. Applies the user's settings (master switch
 * and injection budget) and returns '' when memory is off or has nothing to
 * say, so callers can concatenate it unconditionally.
 *
 * Deliberately server-side rather than composed by the client: voice turns, the
 * WhatsApp bot, the resume subscriber and the Crucix dispatcher all reach these
 * routes without going through the composer, and every one of them should get
 * the same memory.
 */
export function memoryContextForTurn(params: { projectSlug?: string; query: string }): string {
  const { memory } = loadSettings();
  if (!memory.enabled) return '';
  try {
    return recallBlock({
      projectSlug: params.projectSlug,
      query: params.query,
      limit: memory.maxInjected,
      halfLifeDays: memory.halfLifeDays,
    });
  } catch {
    return ''; // a corrupt store must not block the turn
  }
}

function renderBlock(records: MemoryRecord[], now: number): string {
  if (!records.length) return '';

  const lines: string[] = [
    '<cortex_memory>',
    'Stored beliefs from earlier sessions with this user. Treat these as notes, not as verified truth:',
    'they describe what was decided or observed before, and the user may have changed their mind since.',
    'Items marked UNVERIFIED are past their recheck window — confirm before relying on them.',
    '',
  ];

  let used = lines.join('\n').length;
  for (const record of records) {
    const line = renderRecord(record, now);
    if (used + line.length > MAX_BLOCK_CHARS) break;
    lines.push(line);
    used += line.length + 1;
  }

  lines.push('</cortex_memory>');
  return lines.join('\n');
}

function renderRecord(record: MemoryRecord, now: number): string {
  const stale = effectiveStatus(record, { now }) === 'needs_recheck';
  const tag = stale ? `${record.kind} · UNVERIFIED since ${isoDay(record.updatedAt)}` : record.kind;
  const why = record.why ? ` — ${record.why}` : '';
  return `- [${tag}] ${record.claim}${why}`;
}

function isoDay(timestamp: number): string {
  try {
    return new Date(timestamp).toISOString().slice(0, 10);
  } catch {
    return 'unknown';
  }
}

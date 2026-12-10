import crypto from 'crypto';
import type {
  MemoryCandidate,
  MemoryConflictEntry,
  MemoryKind,
  MemoryRecord,
  MemoryScope,
  MemorySource,
} from './types';

/**
 * Pure scoring and reconciliation for long-term memory. No I/O lives here so
 * the decay curve, the recheck threshold and the never-overwrite rule can be
 * asserted directly (see scripts/verify-memory.ts).
 *
 * Decay is computed lazily at read time rather than swept by a cron job: a
 * record's retention is a function of `now`, so a store that nobody opened for
 * a month is already correct the moment it is read.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const HALF_LIFE_DAYS = 30;
export const RECHECK_WINDOW_DAYS = 60;
export const RETIRE_THRESHOLD = 0.05;

/**
 * Kinds whose retention never decays below a floor. A hard constraint ("never
 * create branches") that quietly ages out is far worse than a slightly larger
 * store — forgetting it makes the agent actively do the wrong thing, whereas
 * forgetting a stale `fact` only makes it ask.
 */
const RETENTION_FLOOR_BY_KIND: Partial<Record<MemoryKind, number>> = {
  constraint: 0.5,
  preference: 0.25,
};

export interface ScoreOptions {
  now?: number;
  halfLifeDays?: number;
  recheckWindowDays?: number;
}

/**
 * 0..1 — how much this belief still earns its place. Combines intrinsic worth
 * (importance × confidence) with lived evidence (time since last recall, and
 * how often it has proven relevant).
 */
export function retention(record: MemoryRecord, options: ScoreOptions = {}): number {
  const now = options.now ?? Date.now();
  const halfLife = options.halfLifeDays ?? HALF_LIFE_DAYS;
  const ageDays = Math.max(0, now - (record.lastRecalledAt || record.createdAt)) / DAY_MS;
  const decay = 0.5 ** (ageDays / Math.max(halfLife, 1));
  const usage = Math.min(record.recallCount, 10) / 10;
  const intrinsic = 0.6 * clamp01(record.importance) + 0.4 * clamp01(record.confidence);
  const score = intrinsic * (0.7 * decay + 0.3 * usage);
  const floor = RETENTION_FLOOR_BY_KIND[record.kind] ?? 0;
  return clamp01(Math.max(score, floor * clamp01(record.confidence)));
}

/**
 * 0..∞ — how overdue this claim is for re-verification. Reaching 1 means the
 * record is still believed, but must be confirmed before being relied on.
 * A record with zero volatility (a decision that was made, a preference that
 * was stated) never goes stale on its own.
 */
export function staleness(record: MemoryRecord, options: ScoreOptions = {}): number {
  const now = options.now ?? Date.now();
  const windowMs = (options.recheckWindowDays ?? RECHECK_WINDOW_DAYS) * DAY_MS;
  const volatility = clamp01(record.volatility);
  if (volatility <= 0) return 0;
  return (volatility * Math.max(0, now - record.updatedAt)) / windowMs;
}

/**
 * The status a record actually has right now, folding in time-based transitions
 * that were never written to disk. `superseded` and `retired` are terminal —
 * only a live claim can become due for a recheck.
 */
export function effectiveStatus(record: MemoryRecord, options: ScoreOptions = {}): MemoryRecord['status'] {
  if (record.status === 'superseded' || record.status === 'retired') return record.status;
  return staleness(record, options) >= 1 ? 'needs_recheck' : 'active';
}

/** Whether a record has decayed past the point of being worth carrying. */
export function shouldRetire(record: MemoryRecord, options: ScoreOptions = {}): boolean {
  if (record.status === 'retired') return true;
  if (record.status === 'superseded') return false; // kept as history, deliberately
  return retention(record, options) < RETIRE_THRESHOLD;
}

/** Live claims eligible for injection — retired and superseded ones are not. */
export function isRecallable(record: MemoryRecord, options: ScoreOptions = {}): boolean {
  const status = effectiveStatus(record, options);
  return (status === 'active' || status === 'needs_recheck') && !shouldRetire(record, options);
}

// ── Identity ───────────────────────────────────────────────────────────────

/**
 * Sentence-final punctuation across the scripts this app actually sees, so the
 * same claim written with and without a full stop is one record rather than
 * two. The ASCII set alone would miss 。！？ (CJK), ؟ (Arabic) and । (Devanagari).
 */
const TRAILING_PUNCTUATION = /[.,;:!?。、．，！？؟।॥…]+$/u;

export function normalizeClaim(claim: string): string {
  return String(claim || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    // trim BEFORE stripping punctuation: a claim ending in ". " does not match
    // an end-anchored punctuation class, so the order here decides whether
    // "X." and "  x.  " collapse onto one id.
    .trim()
    .replace(TRAILING_PUNCTUATION, '')
    .trim();
}

export function normalizeSubject(subject: string): string {
  return String(subject || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    || 'general';
}

export function memoryId(scope: MemoryScope, projectSlug: string | undefined, subject: string, claim: string): string {
  const key = [scope, projectSlug || '', normalizeSubject(subject), normalizeClaim(claim)].join('|');
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

/**
 * Scripts written without spaces between words. Splitting these on punctuation
 * produces one token per sentence, which can then only match a byte-identical
 * sentence — i.e. no retrieval at all. They are indexed as character bigrams
 * instead, the standard cheap substitute for a word segmenter.
 *
 * Hangul is deliberately absent: Korean does put spaces between words.
 *
 * Script_Extensions rather than Script, because characters that belong to a
 * script in practice but are catalogued as Common would otherwise split a word
 * in half — the prolonged sound mark in サーバー being the obvious one.
 */
const UNSEGMENTED_SCRIPT =
  /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Thai}\p{Script_Extensions=Khmer}\p{Script_Extensions=Lao}\p{Script_Extensions=Myanmar}\p{Script_Extensions=Tibetan}]/u;

/**
 * Unicode-aware tokenizer, written to work in whatever language the user
 * actually speaks rather than only in the ones that look like English.
 *
 * The graph's own tokenizer (lib/knowledge-graph/search.ts) splits on
 * `[^a-z0-9]`, which shreds accented Vietnamese into fragments and erases
 * every non-Latin script outright — memory is queried with the user's own
 * prose, so it cannot use it.
 */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  // `\p{M}` keeps combining marks attached to their base letter: Thai vowel
  // signs and Devanagari matras are marks, not letters, so splitting on
  // non-letters would cut words apart mid-syllable.
  const chunks = String(text || '').normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u);

  for (const chunk of chunks) {
    if (!chunk) continue;
    if (!UNSEGMENTED_SCRIPT.test(chunk)) {
      if (chunk.length > 1) out.push(chunk);
      continue;
    }
    // Mixed chunks are common ("ポート3100で"): index the unsegmented runs as
    // bigrams but keep embedded numbers and Latin words whole, so a version
    // number or a port stays exactly searchable.
    for (const run of runsBySegmentability(chunk)) {
      if (!run.unsegmented) {
        if (run.text.length > 1) out.push(run.text);
        continue;
      }
      const chars = [...run.text];
      if (chars.length === 1) {
        out.push(run.text); // a lone CJK character is a word
        continue;
      }
      for (let i = 0; i + 1 < chars.length; i += 1) out.push(chars[i] + chars[i + 1]);
    }
  }
  return out;
}

function runsBySegmentability(chunk: string): Array<{ unsegmented: boolean; text: string }> {
  const runs: Array<{ unsegmented: boolean; text: string }> = [];
  for (const char of chunk) {
    const unsegmented = UNSEGMENTED_SCRIPT.test(char);
    const last = runs[runs.length - 1];
    if (last && last.unsegmented === unsegmented) last.text += char;
    else runs.push({ unsegmented, text: char });
  }
  return runs;
}

export function keywordsFor(candidate: Pick<MemoryCandidate, 'subject' | 'claim' | 'why'>): string[] {
  const tokens = new Set([
    ...tokenize(candidate.subject.replace(/\./g, ' ')),
    ...tokenize(candidate.claim),
    ...tokenize(candidate.why || ''),
  ]);
  // Generous cap: bigram-indexed scripts produce roughly one token per
  // character, so a 40-token ceiling would truncate a normal Japanese claim.
  return [...tokens].slice(0, 96);
}

/**
 * 0..1 lexical overlap between a query and a record. Kept separate from
 * retention so retrieval is `relevance × retention` — a strongly held belief
 * about an unrelated topic must not outrank a fresh, on-topic one.
 */
export function lexicalScore(queryTokens: Set<string>, record: MemoryRecord): number {
  if (!queryTokens.size) return 0;
  const recordTokens = new Set([...record.keywords, ...tokenize(record.claim), ...tokenize(record.subject.replace(/\./g, ' '))]);
  let hits = 0;
  for (const token of queryTokens) if (recordTokens.has(token)) hits += 1;
  return hits / queryTokens.size;
}

// ── Reconciliation ─────────────────────────────────────────────────────────

export interface ReconcileResult {
  records: MemoryRecord[];
  /** The record that now represents this subject. */
  record: MemoryRecord;
  /** Set when an older active claim was superseded rather than overwritten. */
  conflict?: MemoryConflictEntry;
  /** True when an identical claim already existed and was merely reinforced. */
  reinforced: boolean;
}

/**
 * Fold one extracted candidate into a scope's records.
 *
 * The rule that matters: a newer claim on a subject NEVER overwrites the old
 * one. The old record stays on disk with `status: 'superseded'` and a
 * `supersededBy` pointer, both sides get a `conflictsWith` back-reference, and
 * the caller gets a conflict entry to log. That is what makes memory auditable
 * — "why does it think that" always has an answer, including for beliefs that
 * have since been replaced.
 */
export function reconcile(
  records: MemoryRecord[],
  candidate: MemoryCandidate,
  source: MemorySource,
  projectSlug: string | undefined,
  options: ScoreOptions = {},
): ReconcileResult {
  const now = options.now ?? Date.now();
  const subject = normalizeSubject(candidate.subject);
  const scopedSlug = candidate.scope === 'project' ? projectSlug : undefined;
  const id = memoryId(candidate.scope, scopedSlug, subject, candidate.claim);

  const existingSame = records.find((record) => record.id === id);
  if (existingSame) {
    // The same claim, said again. Reinforce rather than duplicate: bump
    // confidence toward (but never past) certainty and refresh the clock that
    // drives recheck, since the claim was just re-confirmed by a new turn.
    const next: MemoryRecord = {
      ...existingSame,
      confidence: clamp01(Math.max(existingSame.confidence, candidate.confidence) + 0.05),
      importance: Math.max(existingSame.importance, clamp01(candidate.importance)),
      updatedAt: now,
      status: existingSame.status === 'superseded' ? 'active' : existingSame.status,
      supersededBy: existingSame.status === 'superseded' ? undefined : existingSame.supersededBy,
      sources: appendSource(existingSame.sources, source),
    };
    return {
      records: records.map((record) => (record.id === id ? next : record)),
      record: next,
      reinforced: true,
    };
  }

  const created: MemoryRecord = {
    id,
    scope: candidate.scope,
    projectSlug: scopedSlug,
    subject,
    kind: candidate.kind,
    claim: candidate.claim.trim(),
    why: candidate.why?.trim() || undefined,
    keywords: keywordsFor({ subject, claim: candidate.claim, why: candidate.why }),
    importance: clamp01(candidate.importance),
    confidence: clamp01(candidate.confidence),
    volatility: clamp01(candidate.volatility),
    createdAt: now,
    updatedAt: now,
    lastRecalledAt: now,
    recallCount: 0,
    status: 'active',
    sources: [source],
  };

  // A competing live claim on the same subject: keep both, mark the old one.
  const rival = records.find(
    (record) => record.subject === subject
      && record.scope === candidate.scope
      && record.projectSlug === scopedSlug
      && record.status !== 'superseded'
      && record.status !== 'retired',
  );

  if (!rival) {
    return { records: [...records, created], record: created, reinforced: false };
  }

  const supersededRival: MemoryRecord = {
    ...rival,
    status: 'superseded',
    supersededBy: created.id,
    updatedAt: now,
    conflictsWith: addUnique(rival.conflictsWith, created.id),
  };
  created.conflictsWith = addUnique(created.conflictsWith, rival.id);

  return {
    records: [...records.map((record) => (record.id === rival.id ? supersededRival : record)), created],
    record: created,
    reinforced: false,
    conflict: {
      at: now,
      scope: candidate.scope,
      projectSlug: scopedSlug,
      subject,
      previousId: rival.id,
      previousClaim: rival.claim,
      nextId: created.id,
      nextClaim: created.claim,
    },
  };
}

function appendSource(sources: MemorySource[], source: MemorySource): MemorySource[] {
  const deduped = sources.filter((entry) => entry.sessionId !== source.sessionId);
  return [...deduped, source].slice(-10);
}

function addUnique(list: string[] | undefined, value: string): string[] {
  const set = new Set(list || []);
  set.add(value);
  return [...set];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

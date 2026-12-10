import type { EngineKind } from '../engines/types';

/**
 * Long-term memory domain model.
 *
 * This is a *belief store*, deliberately distinct from the Knowledge Graph
 * (lib/knowledge-graph). The graph is an index: it answers "what do we know
 * about X" by aggregating the documents that mention X. Memory answers a
 * different question — "what did we settle on, how does this user like to work,
 * and which of those beliefs has gone stale" — so its unit is a single
 * defensible claim carrying scores, not an entity carrying references.
 *
 * Three scores drive everything (see score.ts):
 *   retention  — is this still worth carrying into future sessions?
 *   staleness  — has enough time passed that it must be re-verified?
 *   conflict   — does a newer claim contradict this one? (flagged, never
 *                silently overwritten)
 */

export const MEMORY_KINDS = ['preference', 'decision', 'constraint', 'fact', 'reference'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const MEMORY_STATUSES = ['active', 'needs_recheck', 'superseded', 'retired'] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export type MemoryScope = 'global' | 'project';

/** Where a claim came from, so the UI can trace any belief back to a transcript. */
export interface MemorySource {
  providerKind: EngineKind;
  slug: string;
  sessionId: string;
  timestamp: number;
}

export interface MemoryRecord {
  /** Stable hash of `${scope}|${projectSlug}|${subject}|${normalizedClaim}`. */
  id: string;
  scope: MemoryScope;
  /** Required when scope === 'project'; the engine project slug. */
  projectSlug?: string;
  /**
   * Grouping key for contradiction detection — a dotted topic path such as
   * `tooling.package-manager` or `git.branching`. Two active records sharing a
   * subject within a scope are, by definition, competing claims.
   */
  subject: string;
  kind: MemoryKind;
  /** One claim, one sentence. */
  claim: string;
  /** Why it was decided — the part that makes a claim reusable rather than arbitrary. */
  why?: string;
  /** Lowercased tokens used by the lexical retrieval pass. */
  keywords: string[];

  /** 0..1 — durable value beyond the session it came from. */
  importance: number;
  /** 0..1 — how sure the extractor is that this is really what was meant. */
  confidence: number;
  /** 0..1 — how likely this goes out of date on its own (drives recheck). */
  volatility: number;

  createdAt: number;
  updatedAt: number;
  /** Last time this record was actually injected into a turn. */
  lastRecalledAt: number;
  recallCount: number;

  status: MemoryStatus;
  /** Set on the older record when a newer claim wins the same subject. */
  supersededBy?: string;
  /** Two-way pointers between competing claims. Never used to delete. */
  conflictsWith?: string[];
  sources: MemorySource[];
}

/** One scope's on-disk file. */
export interface MemoryStoreFile {
  version: number;
  scope: MemoryScope;
  projectSlug?: string;
  updatedAt: number;
  records: MemoryRecord[];
}

/** What the extractor emits, before scoring/reconciliation turns it into a record. */
export interface MemoryCandidate {
  scope: MemoryScope;
  subject: string;
  kind: MemoryKind;
  claim: string;
  why?: string;
  importance: number;
  confidence: number;
  volatility: number;
}

/** One line appended to conflicts.log.jsonl whenever a claim supersedes another. */
export interface MemoryConflictEntry {
  at: number;
  scope: MemoryScope;
  projectSlug?: string;
  subject: string;
  previousId: string;
  previousClaim: string;
  nextId: string;
  nextClaim: string;
}

export const MEMORY_STORE_VERSION = 1;

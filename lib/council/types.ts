import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';

// Persisted council configuration (lives in settings.json). Both fields are
// constrained to installed local `EngineKind`s. When `members` is empty the
// orchestrator falls back to all enabled providers; when `chairman` is null it
// falls back to `settings.defaultProvider` — so an unconfigured user still gets
// a working local council anchored on their single default provider.
export interface CouncilSettings {
  members: EngineKind[];
  chairman: EngineKind | null;
}

// A single council member: one local provider running its configured model.
// Members are always local `EngineKind` providers — the council never calls a
// cloud/OpenRouter endpoint (see docs/FEATURES.md, Council mode).
export interface CouncilMember {
  // Stable per-run id used to correlate stream events with a member without
  // leaking its provider identity into the anonymized review stage.
  id: string;
  provider: EngineKind;
  model: string;
  reasoning?: ReasoningLevel;
}

// Stage 1: each member's independent answer to the user's question.
export interface CouncilStage1Result {
  memberId: string;
  provider: EngineKind;
  model: string;
  response: string;
}

// Stage 2: each member's peer review of the anonymized answers, plus the
// parsed best-to-worst ranking of anonymized labels ("Response A", …).
export interface CouncilStage2Result {
  memberId: string;
  provider: EngineKind;
  model: string;
  ranking: string;
  parsedRanking: string[];
}

// Stage 3: the chairman's synthesized final answer.
export interface CouncilStage3Result {
  memberId: string;
  provider: EngineKind;
  model: string;
  response: string;
}

// One entry in the aggregate leaderboard: a member's average peer rank.
export interface CouncilAggregateEntry {
  memberId: string;
  provider: EngineKind;
  model: string;
  averageRank: number;
  rankingsCount: number;
}

export interface CouncilMetadata {
  // Anonymized label ("Response A") → member id, revealed to the client only
  // after stage 2 so the review stays blind while models rank each other.
  labelToMemberId: Record<string, string>;
  aggregateRankings: CouncilAggregateEntry[];
}

export interface CouncilResult {
  stage1: CouncilStage1Result[];
  stage2: CouncilStage2Result[];
  stage3: CouncilStage3Result;
  metadata: CouncilMetadata;
}

// NDJSON events streamed from POST /api/council. Discriminated on `type`, and
// tagged with `memberId`/`stage` so the client can route them into the right
// column without buffering the whole run. Mirrors the session NDJSON contract
// documented in docs/INTERFACES.md.
export type CouncilStreamEvent =
  | { type: 'roster'; members: Array<{ id: string; provider: EngineKind; model: string }> }
  | { type: 'stage1_delta'; memberId: string; text: string }
  | { type: 'stage1_done'; result: CouncilStage1Result }
  | { type: 'stage1_error'; memberId: string; provider: EngineKind; error: string }
  | { type: 'stage2_delta'; memberId: string; text: string }
  | { type: 'stage2_done'; results: CouncilStage2Result[]; metadata: CouncilMetadata }
  | { type: 'stage3_delta'; text: string }
  | { type: 'stage3_done'; result: CouncilStage3Result }
  | { type: 'done' }
  | { type: 'error'; error: string };

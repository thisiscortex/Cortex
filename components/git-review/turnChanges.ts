import type { MessageChangeSummary } from '@/lib/types';
import type { EngineKind } from '@/lib/engines/types';
import type { GitReviewData, TurnBaseline } from './types';

type FinalizedTurnState = 'done' | 'stopped' | 'error';

function isFinalizedTurnState(state: TurnBaseline['state']): state is FinalizedTurnState {
  return state === 'done' || state === 'stopped' || state === 'error';
}

export function messageChangeSummaryFromTurnBaseline(
  baseline: TurnBaseline,
): MessageChangeSummary | null {
  if (
    baseline.legacy
    || !baseline.finalizedAt
    || !isFinalizedTurnState(baseline.state)
    || !baseline.summary?.files
    || !baseline.files?.length
  ) {
    return null;
  }
  return {
    baselineId: baseline.baselineId,
    scope: 'turn',
    createdAt: baseline.createdAt,
    repoRoot: baseline.repoRoot,
    branch: baseline.branch,
    head: baseline.head,
    summary: baseline.summary,
    files: baseline.files,
    state: baseline.state,
    ...(baseline.turnId ? { turnId: baseline.turnId } : {}),
    undone: !!baseline.undoneAt,
  };
}

export function gitReviewUrlForLocalSession(
  provider: EngineKind,
  slug: string,
  sessionId: string,
): string | null {
  if (!provider || !slug || !sessionId) return null;
  const query = new URLSearchParams({ provider });
  return `/api/git/session/${canonicalPathSegment(slug)}/${canonicalPathSegment(sessionId)}?${query}`;
}

function canonicalPathSegment(value: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(value));
  } catch {
    return encodeURIComponent(value);
  }
}

export function withGitReviewQuery(
  reviewUrl: string,
  values: Record<string, string>,
): string {
  const [path, existing = ''] = reviewUrl.split('?', 2);
  const query = new URLSearchParams(existing);
  Object.entries(values).forEach(([key, value]) => query.set(key, value));
  const serialized = query.toString();
  return serialized ? `${path}?${serialized}` : path;
}

export function messageChangeSummaryFromGitReview(data: GitReviewData): MessageChangeSummary | null {
  if (
    !data.baselineId
    || data.baselineLegacy
    || !data.baselineFinalizedAt
    || !isFinalizedTurnState(data.baselineState)
  ) {
    return null;
  }
  return {
    baselineId: data.baselineId,
    scope: 'turn',
    createdAt: data.baselineCreatedAt || data.baselineFinalizedAt,
    repoRoot: data.repoRoot,
    branch: data.branch,
    head: data.head,
    summary: data.summary,
    files: data.files,
    state: data.baselineState,
    ...(data.baselineTurnId ? { turnId: data.baselineTurnId } : {}),
    undone: !!data.baselineUndoneAt,
  };
}

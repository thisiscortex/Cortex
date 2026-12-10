import {
  applySessionTranscriptPage,
  EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE,
  snapshotSessionTranscriptPages,
  type SessionTranscriptPageClientPayload,
  type SessionTranscriptPageClientState,
} from './page-client';
import type { SessionTranscriptPageConversation } from './page-service';

export type SessionTranscriptConversationEnvelope = SessionTranscriptPageConversation;

export interface SessionTranscriptPollState {
  readonly navigationEpoch: number;
  readonly appliedRequest: number;
  readonly active: SessionTranscriptPageClientState;
  readonly staged: SessionTranscriptPageClientState | null;
  readonly conversation: SessionTranscriptConversationEnvelope | null;
  readonly loadedStart?: number;
  readonly stagedStart?: number;
  /** Sticky requested coverage; automatic backfill must not expand it on every append. */
  readonly retainedRange?: { readonly start: number; readonly depth: number };
}

export const EMPTY_SESSION_TRANSCRIPT_POLL_STATE: SessionTranscriptPollState = Object.freeze({
  navigationEpoch: 0,
  appliedRequest: 0,
  active: EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE,
  staged: null,
  conversation: null,
});

export function resetSessionTranscriptPollState(navigationEpoch: number): SessionTranscriptPollState {
  return { ...EMPTY_SESSION_TRANSCRIPT_POLL_STATE, navigationEpoch };
}

function validConversation(value: SessionTranscriptConversationEnvelope): boolean {
  if (!value || typeof value.cwd !== 'string' || value.cwd.length === 0
    || typeof value.representationRevision !== 'string' || value.representationRevision.length === 0
    || typeof value.lifecycle?.persistedActiveTurn !== 'boolean') return false;
  const titleValid = value.title?.status === 'unavailable'
    || value.title?.status === 'available' && typeof value.title.value === 'string' && value.title.value.length > 0;
  if (!titleValid) return false;
  if (value.lifecycle.status === 'active') return value.lifecycle.persistedActiveTurn === true;
  if (value.lifecycle.status === 'inactive') return value.lifecycle.persistedActiveTurn === false;
  return value.lifecycle.status === 'unavailable';
}

function sameConversation(
  left: SessionTranscriptConversationEnvelope | null,
  right: SessionTranscriptConversationEnvelope,
): boolean {
  return !!left
    && left.cwd === right.cwd
    && left.representationRevision === right.representationRevision
    && left.lifecycle.status === right.lifecycle.status
    && left.lifecycle.persistedActiveTurn === right.lifecycle.persistedActiveTurn
    && left.title.status === right.title.status
    && (left.title.status === 'unavailable' || right.title.status === 'unavailable' || left.title.value === right.title.value);
}

/** Apply a worker page without mixing generations or accepting late navigation responses. */
export function applySessionTranscriptPollPage(input: {
  readonly state: SessionTranscriptPollState;
  readonly navigationEpoch: number;
  readonly request: number;
  readonly page: SessionTranscriptPageClientPayload;
  readonly conversation: SessionTranscriptConversationEnvelope;
  /** Refreshes retain the oldest loaded cursor; Load Earlier alone advances it. */
  readonly cursorMode?: 'refresh' | 'earlier' | 'restore';
  readonly retainLoadedRange?: boolean;
}): SessionTranscriptPollState {
  if (input.navigationEpoch !== input.state.navigationEpoch || input.request <= input.state.appliedRequest || !validConversation(input.conversation)) {
    return input.state;
  }
  const base = input.state.staged?.generation === input.page.generation
    ? input.state.staged
    : input.state.active.generation === input.page.generation
      ? input.state.active
      : EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE;
  const candidate = applySessionTranscriptPage(base, input.page, { preserveCursor: input.cursorMode === 'refresh' });
  const conversation = sameConversation(input.state.conversation, input.conversation)
    ? input.state.conversation
    : input.conversation;
  const snapshot = snapshotSessionTranscriptPages(candidate);
  const replacementWindowComplete = snapshot.unresolvedEntryCount === 0
    && (candidate.totalItems === 0 || snapshot.presentItemCount > 0);
  const pageStart = input.page.pagination.start;
  const baseStart = base === input.state.staged ? input.state.stagedStart
    : base === input.state.active ? input.state.loadedStart : undefined;
  const loadedStart = Number.isSafeInteger(pageStart) && pageStart! >= 0
    ? Math.min(pageStart!, baseStart ?? pageStart!) : baseStart;
  const range = input.retainLoadedRange ? input.state.retainedRange : undefined;
  // Appends preserve the old start. Rewrites/truncations retain at least the
  // previously requested depth, clamped to the new source, with no mixed generations.
  const targetStart = range ? Math.min(range.start, Math.max(0, candidate.totalEntries - range.depth)) : undefined;
  const missingRetainedRange = targetStart !== undefined && loadedStart !== undefined
    && loadedStart > targetStart && candidate.nextCursor !== null;
  if (missingRetainedRange || (input.state.active.generation !== null && input.state.active.generation !== candidate.generation && !replacementWindowComplete)) {
    return { ...input.state, appliedRequest: input.request, staged: candidate, stagedStart: loadedStart };
  }
  const retainStart = input.cursorMode === 'earlier' && !input.state.staged
    ? loadedStart : targetStart ?? loadedStart;
  let retainedRange = input.retainLoadedRange && (replacementWindowComplete || input.cursorMode === 'earlier') && retainStart !== undefined
    ? { start: retainStart, depth: candidate.totalEntries - retainStart } : range;
  if (range && range.start === retainedRange?.start && range.depth === retainedRange.depth) retainedRange = range;
  return {
    ...input.state,
    appliedRequest: input.request,
    active: candidate,
    staged: null,
    loadedStart,
    stagedStart: undefined,
    retainedRange,
    conversation,
  };
}

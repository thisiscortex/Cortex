import type { ChatMessage } from '@/lib/types';
import { assertSessionForkBoundaryCurrent, type CreateSessionForkBoundaryInput } from './boundary';
import { transitionSessionForkOperation, type SessionForkOperationState } from './operation';
import { writeSessionForkSnapshot, type SessionForkSnapshotManifest } from './snapshot';
import type { SessionForkBoundary } from './types';

export interface PreparedPortableForkDraft {
  readonly state: Extract<SessionForkOperationState, 'ready_draft'>;
  readonly manifest: SessionForkSnapshotManifest;
}

/**
 * Prepare an immutable portable draft. This never invokes a provider target or
 * emits a bootstrap prompt; the target remains uncreated until a later first-send layer.
 */
export function preparePortableForkDraft(input: {
  readonly forkId: string;
  readonly boundary: SessionForkBoundary;
  readonly currentBoundaryInput: CreateSessionForkBoundaryInput;
  readonly messages: readonly ChatMessage[];
  readonly cwd?: string;
  readonly root?: string;
  readonly now?: Date;
}): PreparedPortableForkDraft {
  let state: SessionForkOperationState = 'preparing';
  assertSessionForkBoundaryCurrent(input.boundary, input.currentBoundaryInput);
  state = transitionSessionForkOperation(state, 'snapshotting');
  const manifest = writeSessionForkSnapshot({
    forkId: input.forkId,
    boundary: input.boundary,
    messages: input.messages,
    cwd: input.cwd,
    root: input.root,
    now: input.now,
  });
  const ready = transitionSessionForkOperation(state, 'ready_draft');
  return { state: ready as Extract<SessionForkOperationState, 'ready_draft'>, manifest };
}

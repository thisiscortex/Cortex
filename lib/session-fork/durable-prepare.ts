import type { ChatMessage } from '@/lib/types';
import type { CreateSessionForkBoundaryInput } from './boundary';
import { preparePortableForkDraft, type PreparedPortableForkDraft } from './prepare';
import { reserveSessionForkRequest, SessionForkRequestStoreError } from './request-store';
import { readSessionForkSnapshot, SessionForkSnapshotError } from './snapshot';
import type { SessionForkBoundary } from './types';

function sameBoundary(left: SessionForkBoundary, right: SessionForkBoundary): boolean {
  return left.version === right.version
    && left.source.provider === right.source.provider
    && left.source.providerHomeKey === right.source.providerHomeKey
    && left.source.sessionId === right.source.sessionId
    && left.source.slug === right.source.slug
    && left.sourceRevision === right.sourceRevision
    && left.prefixDigest === right.prefixDigest
    && left.providerTurnId === right.providerTurnId
    && left.recordStartByte === right.recordStartByte
    && left.recordEndByte === right.recordEndByte;
}

function preparedFromExisting(input: {
  readonly forkId: string;
  readonly boundary: SessionForkBoundary;
  readonly cwd?: string;
  readonly root?: string;
}): PreparedPortableForkDraft | null {
  try {
    const snapshot = readSessionForkSnapshot({ forkId: input.forkId, root: input.root });
    if (!sameBoundary(snapshot.manifest.boundary, input.boundary) || snapshot.manifest.cwd !== input.cwd) {
      throw new SessionForkRequestStoreError('idempotency_conflict', 'The saved fork draft does not match this request boundary.');
    }
    return { state: 'ready_draft', manifest: snapshot.manifest };
  } catch (error) {
    if (error instanceof SessionForkSnapshotError && error.code === 'snapshot_missing') return null;
    throw error;
  }
}

/**
 * Link the durable request reservation to its immutable ready draft. A retry
 * never chooses a new fork id and can resume after a crash before or after the
 * archive publication; this layer deliberately creates no provider target.
 */
export function prepareDurablePortableForkDraft(input: {
  readonly clientRequestId: string;
  readonly payloadDigest: string;
  /** Candidate used only for the first reservation. Later retries reuse the stored ID. */
  readonly forkId: string;
  readonly boundary: SessionForkBoundary;
  readonly currentBoundaryInput: CreateSessionForkBoundaryInput;
  readonly messages: readonly ChatMessage[];
  readonly cwd?: string;
  readonly root?: string;
  readonly now?: Date;
}): PreparedPortableForkDraft {
  const reservation = reserveSessionForkRequest({
    clientRequestId: input.clientRequestId,
    payloadDigest: input.payloadDigest,
    forkId: input.forkId,
    root: input.root,
    now: input.now,
  });
  const existing = preparedFromExisting({ forkId: reservation.forkId, boundary: input.boundary, cwd: input.cwd, root: input.root });
  if (existing) return existing;
  try {
    return preparePortableForkDraft({
      forkId: reservation.forkId,
      boundary: input.boundary,
      currentBoundaryInput: input.currentBoundaryInput,
      messages: input.messages,
      cwd: input.cwd,
      root: input.root,
      now: input.now,
    });
  } catch (error) {
    if (!(error instanceof SessionForkSnapshotError) || error.code !== 'snapshot_exists') throw error;
    const concurrent = preparedFromExisting({ forkId: reservation.forkId, boundary: input.boundary, cwd: input.cwd, root: input.root });
    if (concurrent) return concurrent;
    throw error;
  }
}

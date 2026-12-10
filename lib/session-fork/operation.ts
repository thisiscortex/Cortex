export type SessionForkOperationState = 'preparing' | 'snapshotting' | 'ready_draft' | 'failed' | 'cancelled';

const TRANSITIONS: Readonly<Record<SessionForkOperationState, readonly SessionForkOperationState[]>> = Object.freeze({
  preparing: ['snapshotting', 'failed', 'cancelled'],
  snapshotting: ['ready_draft', 'failed', 'cancelled'],
  ready_draft: [],
  failed: [],
  cancelled: [],
});

export class SessionForkOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionForkOperationError';
  }
}

/** Guard the durable portable-draft lifecycle before provider creation exists. */
export function transitionSessionForkOperation(
  current: SessionForkOperationState,
  next: SessionForkOperationState,
): SessionForkOperationState {
  if (!TRANSITIONS[current].includes(next)) {
    throw new SessionForkOperationError(`Fork operation cannot transition from ${current} to ${next}.`);
  }
  return next;
}

import type { Provider } from './types';

export interface ReattachedTurnView {
  readonly key: string;
  readonly turnId: string;
  readonly provider: Provider;
  readonly navigationEpoch: number;
}

export function sameReattachedTurnView(
  left: ReattachedTurnView | null,
  right: ReattachedTurnView,
): boolean {
  return !!left
    && left.key === right.key
    && left.turnId === right.turnId
    && left.provider === right.provider
    && left.navigationEpoch === right.navigationEpoch;
}

/**
 * Persisted worker polling is exclusive with an attached request stream. A
 * reattached owner is the one exception: Cortex still owns Stop/steer, but the
 * selected renderer no longer owns the original NDJSON body.
 */
export function shouldObserveWorkerTranscript(input: {
  readonly workerEligible: boolean;
  readonly sendPreparing: boolean;
  readonly responding: boolean;
  readonly activeKey: string | null;
  readonly navigationEpoch: number;
  readonly provider: Provider | null;
  readonly reattachedTurn: ReattachedTurnView | null;
}): boolean {
  if (!input.workerEligible || input.sendPreparing) return false;
  if (!input.responding) return true;
  const owner = input.reattachedTurn;
  return !!owner
    && owner.key === input.activeKey
    && owner.provider === input.provider
    && owner.navigationEpoch === input.navigationEpoch;
}

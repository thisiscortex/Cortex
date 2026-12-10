import { tryAcquireSessionTurn } from '@/lib/session-turn-gate';
import { registerActiveTurn, requestActiveTurnStop, unregisterActiveTurn } from '@/lib/turn-control-registry';
import type { EngineKind } from '@/lib/engines/types';

/**
 * Shared lifecycle for one headless provider turn that Cortex starts on its own
 * behalf (session delegation children, Council members). It owns the parts that
 * must be identical everywhere: the fresh-session turn-gate lease, the
 * active-turn registration (so the turn is Stoppable, listed as running, and
 * blocks a provider CLI update), canonical-identity adoption, and cleanup.
 * What the turn actually asks the provider stays with the caller.
 */
export class ChildTurnError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export interface ChildTurnOptions {
  provider: EngineKind;
  /** Unique active-turn id. */
  turnId: string;
  /** Unique placeholder session id for the fresh-session lease (a draft id). */
  draftId: string;
  /** Short human label shown in the running-turn list. */
  label: string;
  /** Aborting this stops the provider turn; the runner never aborts it itself. */
  controller: AbortController;
}

export interface ChildTurnContext {
  /** Mark the turn as running. Call once, right before the provider turn starts. */
  begin(): void;
  /** Pass as `runTurn({ control })` so the lease follows the provider's canonical session id. */
  readonly engineControl: {
    onSessionIdentified: (sessionId: string) => void;
    onSessionResumable: (sessionId: string) => void;
  };
}

export async function runChildTurn<T>(options: ChildTurnOptions, run: (context: ChildTurnContext) => Promise<T>): Promise<T> {
  const { provider, turnId, draftId, label, controller } = options;
  const lease = tryAcquireSessionTurn(provider, draftId, turnId);
  if (!lease) throw new ChildTurnError('session_busy', 'The provider session is busy.');
  const control = registerActiveTurn({ turnId, provider, label });
  let identityConflict = false;
  const adopt = (sessionId: string) => {
    if (!lease.moveTo(sessionId)) {
      identityConflict = true;
      requestActiveTurnStop(turnId);
    }
    control.markSessionIdentified(sessionId);
  };
  let succeeded = false;
  try {
    let result: T;
    try {
      result = await run({
        begin: () => control.beginRun(controller),
        engineControl: {
          onSessionIdentified: adopt,
          onSessionResumable: (sessionId) => { adopt(sessionId); control.markSessionResumable(sessionId); },
        },
      });
    } catch (error) {
      // A collision stops the turn, so the provider rejects with an interrupt; report the real cause, not a cancellation.
      if (identityConflict) throw new ChildTurnError('session_busy', 'The session identity collided with another active turn.');
      throw error;
    }
    if (identityConflict) throw new ChildTurnError('session_busy', 'The session identity collided with another active turn.');
    succeeded = !controller.signal.aborted;
    return result;
  } finally {
    control.endRun(controller);
    control.finish(succeeded ? 'completed' : 'failed');
    unregisterActiveTurn(turnId, succeeded ? 'completed' : 'failed');
    lease.release();
  }
}

import { approvalTurnSessionId } from './approval-registry';
import { ENGINE_KINDS } from './engines/types';
import { activeTurnSnapshot, controllableTurnIdForSession } from './turn-control-registry';
import { delegatedChild } from './session-delegation/children';

/**
 * A realtime voice call registers one approval turn for the whole call
 * (`codex-realtime:<sessionId>:<uuid>`), while each delegated executor turn
 * registers its active turn under its own id. Cortex MCP calls from a voice
 * executor therefore carry the call's approval id, not the active turn's.
 */
export const REALTIME_APPROVAL_TURN_PREFIX = 'codex-realtime:';

/**
 * Whether `turnId` authorizes a Cortex MCP call for capability `sessionId` right
 * now: the approval turn belongs to that session and its turn is running and
 * not stopping. For a realtime call, the session's running executor turn counts.
 */
export function isActiveAuthorizedTurn(turnId: string, sessionId: string, options: { allowSubagent?: boolean } = {}): boolean {
  if (!turnId || !sessionId || approvalTurnSessionId(turnId) !== sessionId) return false;
  // A delegated subagent is refused unless the route has its own subagent policy.
  if (delegatedChild(turnId) && !options.allowSubagent) return false;
  const direct = activeTurnSnapshot(turnId);
  if (direct) return !direct.stopRequested;
  if (!turnId.startsWith(REALTIME_APPROVAL_TURN_PREFIX)) return false;
  return ENGINE_KINDS.some((provider) => controllableTurnIdForSession(provider, sessionId) !== null);
}

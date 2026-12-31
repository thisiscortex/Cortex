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

/**
 * The running turn behind an authorized call, or null when the call is refused.
 * For a realtime call this is the session's executor turn, which carries the
 * provider and session that the call's approval id does not.
 */
export function authorizedTurnSnapshot(turnId: string, sessionId: string, options: { allowSubagent?: boolean } = {}) {
  if (!isActiveAuthorizedTurn(turnId, sessionId, options)) return null;
  const direct = activeTurnSnapshot(turnId);
  if (direct) return direct;
  for (const provider of ENGINE_KINDS) {
    const executorTurnId = controllableTurnIdForSession(provider, sessionId);
    if (executorTurnId) return activeTurnSnapshot(executorTurnId);
  }
  return null;
}

/**
 * The session a realtime call's approval id now belongs to, for a capability of
 * that session or of the id the call started under. A call opened on a new chat
 * is rebound from its draft id to the provider's session during the first turn,
 * while the executor's MCP worker keeps the capability minted before that.
 */
export function realtimeCallSessionId(turnId: string, capabilitySessionId: string): string | null {
  if (!turnId.startsWith(REALTIME_APPROVAL_TURN_PREFIX) || !capabilitySessionId || delegatedChild(turnId)) return null;
  const sessionId = approvalTurnSessionId(turnId);
  if (!sessionId) return null;
  return capabilitySessionId === sessionId || turnId.startsWith(`${REALTIME_APPROVAL_TURN_PREFIX}${capabilitySessionId}:`)
    ? sessionId
    : null;
}

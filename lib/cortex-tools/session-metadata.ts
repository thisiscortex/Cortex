import { normalizeDisplayName, readProviderDisplayNames, setProjectDisplayName } from '@/lib/display-names';
import { getEngine } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { bestEffortRefreshSessionCatalogAfterMutation } from '@/lib/session-catalog/service';
import { applySessionRenameNow, queueSessionRenameForTurn } from '@/lib/session-rename-queue';
import { SESSION_RENAME_CAN_RESET } from '@/lib/session-rename-capabilities';
import { sessionRenameResetError } from '@/lib/session-rename-guard';
import { readSessionPins, setSessionPinned } from '@/lib/session-pins';
import { CortexToolError, type CortexToolArguments } from './contract';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { sendTurnHandoffEvent } from '@/lib/approval-registry';

/**
 * Current-chat rename cannot run mid-turn, so it is queued and applied by the
 * route that owns the turn once the turn ends. The Cortex window, when one is
 * attached, is told at once so it can show the new title; the rename itself
 * no longer depends on that window.
 */
export function queueSessionRenameIfCurrent(turnId: string, args: CortexToolArguments): Record<string, unknown> | null {
  const turn = activeTurnSnapshot(turnId);
  const hasIdentity = args.provider !== undefined;
  if (!turn) {
    if (hasIdentity) return null;
    throw new CortexToolError('current_session_unavailable', 'The current Cortex session is not available for rename.', 409);
  }
  if (hasIdentity && (args.provider !== turn.provider || args.slug !== turn.slug || args.conversationId !== turn.sessionId)) return null;
  const name = normalizeDisplayName(args.name);
  if (!name && !SESSION_RENAME_CAN_RESET[turn.provider]) {
    const error = sessionRenameResetError(turn.provider);
    throw new CortexToolError('session_metadata_failed', error.message, error.status);
  }
  queueSessionRenameForTurn(turnId, name);
  // Best effort: only a live Cortex window renders the title early.
  sendTurnHandoffEvent(turnId, { type: 'session_rename_request', id: turnId, name: name ?? '' });
  return {
    queued: true,
    provider: turn.provider,
    name,
    message: 'Session rename queued; it applies after this turn ends. Reply briefly that it is queued, then end this turn.',
  };
}

export async function mutateSessionMetadata(tool: string, args: CortexToolArguments): Promise<Record<string, unknown>> {
  const provider = args.provider as EngineKind;
  const slug = String(args.slug);
  try {
    if (tool === 'session_rename') {
      const sessionId = String(args.conversationId);
      const name = normalizeDisplayName(args.name);
      if (!name && !SESSION_RENAME_CAN_RESET[provider]) throw sessionRenameResetError(provider);
      const renamed = await applySessionRenameNow({ provider, slug, sessionId }, name);
      return { provider, slug, conversationId: sessionId, name, title: renamed.title ?? name, refreshed: renamed.refreshed };
    }
    if (tool === 'session_pin') {
      const sessionId = String(args.conversationId);
      getEngine(provider).readSession(slug, sessionId);
      setSessionPinned(provider, slug, sessionId, args.pinned === true);
      const pins = readSessionPins(provider);
      return { provider, slug, conversationId: sessionId, pinned: pins.some((pin) => pin.slug === slug && pin.sessionId === sessionId), pins };
    }
    if (tool === 'project_rename') {
      const name = setProjectDisplayName(provider, slug, args.name);
      const snapshot = await bestEffortRefreshSessionCatalogAfterMutation(provider);
      const row = snapshot?.rows.find((candidate) => candidate.slug === slug);
      const readback = readProviderDisplayNames(provider).projects[slug] ?? null;
      if (readback !== name) throw new CortexToolError('project_rename_readback_failed', 'The project display-name readback did not match.', 502);
      return { provider, slug, name, label: row?.projectLabel ?? name, refreshed: snapshot !== null };
    }
  } catch (error) {
    if (error instanceof CortexToolError) throw error;
    const status = typeof (error as { status?: unknown })?.status === 'number' ? Number((error as { status: number }).status) : 400;
    throw new CortexToolError('session_metadata_failed', error instanceof Error ? error.message : 'Session metadata update failed.', status);
  }
  throw new CortexToolError('unknown_tool', 'Unknown session metadata tool.', 404);
}

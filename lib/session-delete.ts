import { clearSessionApprovalGrants, unregisterSessionApprovals } from '@/lib/approval-registry';
import { deleteSessionDisplayName } from '@/lib/display-names';
import type { Engine, EngineKind } from '@/lib/engines/types';
import { revokeInternalBrowserCapabilities } from '@/lib/internal-browser-capability';
import { deleteBrainHistory } from '@/lib/perspectives/history';
import { pruneProjectPin } from '@/lib/project-pins';
import { pruneProjectTagAssignment } from '@/lib/project-tags';
import { bestEffortRefreshSessionCatalogAfterMutation, sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { pruneSessionPins } from '@/lib/session-pins';
import { stopSideChatsForSession } from '@/lib/session-side-chat/service';
import { deleteSessionSettingsForIdentity } from '@/lib/session-settings';
import { sessionResponseCache, sessionResponseIdentity } from '@/lib/session-transcripts/response-cache';
import { clearSubagentServerCaches } from '@/lib/subagents';

function settingsIdentity(provider: EngineKind, sessionId: string) {
  return { provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId } as const;
}

function isMissingSessionDeleteError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const missing = error as { code?: unknown; status?: unknown };
  return missing.code === 'ENOENT' || missing.status === 404;
}

/**
 * Deletes one provider session and every Cortex record that points at it.
 * Shared by the session DELETE route and Storage cleanup so a cleaned-up
 * session leaves no pin, alias, setting or grant behind.
 */
export async function deleteProviderSession(input: {
  engine: Pick<Engine, 'deleteSession'>;
  provider: EngineKind;
  slug: string;
  sessionId: string;
}): Promise<{ refreshed: boolean }> {
  const { engine, provider, slug, sessionId } = input;
  if (!engine.deleteSession) throw new Error('Deleting this session type is not supported');
  try {
    engine.deleteSession(slug, sessionId);
  } catch (error) {
    // The provider artifact may already have been removed outside Cortex.
    // Treat that as an idempotent delete so stale Cortex state can reconcile.
    if (!isMissingSessionDeleteError(error)) throw error;
  }
  clearSubagentServerCaches();
  sessionResponseCache().invalidate(sessionResponseIdentity(provider, sessionCatalogHomeIdentity(provider), slug, sessionId));
  deleteSessionSettingsForIdentity(settingsIdentity(provider, sessionId));
  deleteBrainHistory(settingsIdentity(provider, sessionId));
  clearSessionApprovalGrants(sessionId);
  unregisterSessionApprovals(sessionId);
  revokeInternalBrowserCapabilities(sessionId);
  revokeInternalBrowserCapabilities(`session:${provider}:${sessionId}`);
  stopSideChatsForSession(provider, sessionId);
  try { deleteSessionDisplayName(provider, slug, sessionId); }
  catch { /* Provider deletion already succeeded; a stale display alias is harmless. */ }
  try { pruneSessionPins(provider, slug, [sessionId]); }
  catch { /* A stale pin never renders once its session is gone. */ }
  const snapshot = await bestEffortRefreshSessionCatalogAfterMutation(provider);
  if (snapshot && !snapshot.rows.some((row) => row.slug === slug)) {
    try { pruneProjectPin(provider, slug); }
    catch { /* Provider deletion already succeeded; a dormant project pin is harmless. */ }
    try { pruneProjectTagAssignment(provider, slug); }
    catch { /* Provider deletion already succeeded; a dormant folder tag is harmless. */ }
  }
  return { refreshed: snapshot !== null };
}

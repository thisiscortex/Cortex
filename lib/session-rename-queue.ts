import type { EngineKind } from '@/lib/engines/types';
import { getEngine } from '@/lib/engines';
import { bestEffortRefreshSessionCatalogAfterMutation, sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { renameSession } from '@/lib/session-rename';
import { assertSessionCanRename } from '@/lib/session-rename-guard';
import { sessionResponseCache, sessionResponseIdentity } from '@/lib/session-transcripts/response-cache';

/**
 * Agent-requested renames of the agent's own session.
 *
 * A session cannot be renamed while its turn runs (the provider is still
 * writing the transcript), so `session_rename` on the current chat only
 * records the request here. The route that owns the turn applies it after
 * the turn ends — independently of whether a Cortex window is still
 * attached to the stream. Process memory only: a restart drops pending
 * requests, which is the same lifetime as the turn that queued them.
 */

export interface SessionRenameTarget {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

export interface AppliedSessionRename {
  provider: EngineKind;
  slug: string;
  sessionId: string;
  name: string | null;
  title: string | null;
  derivedTitle: string | null;
  refreshed: boolean;
}

export type QueuedSessionRenameOutcome =
  | { ok: true; rename: AppliedSessionRename }
  | { ok: false; name: string | null; error: string };

interface QueuedRename {
  readonly name: string | null;
  readonly queuedAt: number;
}

/** Bounds for requests whose turn never reaches a settling route. */
const MAX_QUEUED = 128;
const QUEUED_TTL_MS = 6 * 60 * 60 * 1000;
/** Persisted mid-turn markers can trail the turn's end briefly. */
const RETRY_DELAYS_MS = [500, 1500, 3000];

declare global {
  // eslint-disable-next-line no-var
  var __cortexQueuedSessionRenames: Map<string, QueuedRename> | undefined;
}
const queued = globalThis.__cortexQueuedSessionRenames || new Map<string, QueuedRename>();
globalThis.__cortexQueuedSessionRenames = queued;

function prune(now: number): void {
  for (const [turnId, entry] of queued) {
    if (now - entry.queuedAt > QUEUED_TTL_MS) queued.delete(turnId);
  }
  while (queued.size > MAX_QUEUED) queued.delete(queued.keys().next().value!);
}

/** Record the rename for `turnId`; a later request in the same turn replaces it. */
export function queueSessionRenameForTurn(turnId: string, name: string | null): void {
  const now = Date.now();
  queued.delete(turnId);
  queued.set(turnId, { name, queuedAt: now });
  prune(now);
}

export function hasQueuedSessionRename(turnId: string): boolean {
  return queued.has(turnId);
}

/** Remove and return the turn's request; null when none was queued. */
export function takeQueuedSessionRename(turnId: string): { name: string | null } | null {
  const entry = queued.get(turnId);
  if (!entry) return null;
  queued.delete(turnId);
  return { name: entry.name };
}

/** Rename an idle session and publish it to the catalog — the same contract as the sidebar rename route. */
export async function applySessionRenameNow(target: SessionRenameTarget, name: string | null): Promise<AppliedSessionRename> {
  const { provider, slug, sessionId } = target;
  assertSessionCanRename({ provider, slug, sessionId, engine: getEngine(provider) });
  await renameSession({ provider, slug, sessionId, name });
  sessionResponseCache().invalidate(sessionResponseIdentity(provider, sessionCatalogHomeIdentity(provider), slug, sessionId));
  const snapshot = await bestEffortRefreshSessionCatalogAfterMutation(provider);
  const row = snapshot?.rows.find((candidate) => candidate.slug === slug && candidate.sessionId === sessionId);
  return {
    provider,
    slug,
    sessionId,
    name,
    title: row?.title ?? name,
    derivedTitle: row?.derivedTitle ?? null,
    refreshed: snapshot !== null,
  };
}

function errorStatus(error: unknown): number | null {
  const status = (error as { status?: unknown })?.status;
  return typeof status === 'number' ? status : null;
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); });

/**
 * Apply the rename `turnId` queued, once its turn has been unregistered.
 * Returns null when the turn queued nothing. Never throws: the outcome
 * carries the error so the caller can report it without breaking cleanup.
 */
export async function settleQueuedSessionRename(
  turnId: string,
  target: SessionRenameTarget | null,
): Promise<QueuedSessionRenameOutcome | null> {
  const request = takeQueuedSessionRename(turnId);
  if (!request) return null;
  if (!target) {
    return { ok: false, name: request.name, error: 'The session was not created, so it could not be renamed.' };
  }
  for (let attempt = 0; ; attempt += 1) {
    try {
      return { ok: true, rename: await applySessionRenameNow(target, request.name) };
    } catch (error) {
      if (errorStatus(error) === 409 && attempt < RETRY_DELAYS_MS.length) {
        await wait(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      console.warn('[session-rename] queued rename failed', {
        provider: target.provider,
        status: errorStatus(error),
        error: error instanceof Error ? error.message : String(error),
      });
      return { ok: false, name: request.name, error: error instanceof Error ? error.message : 'Could not rename the session.' };
    }
  }
}

/** Stream events telling the owning Cortex window how the queued rename ended. */
export function queuedSessionRenameEvent(outcome: QueuedSessionRenameOutcome): Record<string, unknown> {
  if (outcome.ok) {
    const { provider, slug, sessionId, name, title, derivedTitle, refreshed } = outcome.rename;
    return { type: 'session_rename_applied', provider, slug, sessionId, name: name ?? '', title, derivedTitle, refreshed };
  }
  return { type: 'session_rename_failed', name: outcome.name ?? '', error: outcome.error };
}

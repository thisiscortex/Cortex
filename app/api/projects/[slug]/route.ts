import { NextResponse } from 'next/server';
import { clearSubagentServerCaches } from '@/lib/subagents';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import { deleteProjectSessions, ProjectSessionsError } from '@/lib/project-sessions';
import {
  bestEffortRefreshSessionCatalogAfterMutation,
  mergeSessionCatalogProjectInventory,
  refreshSessionCatalogAfterMutation,
  sessionCatalogHomeIdentity,
} from '@/lib/session-catalog/service';
import type { SessionCatalogSnapshot } from '@/lib/session-catalog/types';
import type { Engine } from '@/lib/engines/types';
import type { Project } from '@/lib/types';
import { hasActiveTurnForSessions } from '@/lib/turn-control-registry';
import { pruneDeletedProjectDisplayNames } from '@/lib/display-names';
import { pruneSessionPins } from '@/lib/session-pins';
import { pruneProjectPin } from '@/lib/project-pins';
import { pruneProjectTagAssignment } from '@/lib/project-tags';
import { PERSISTED_ACTIVE_TURN_PROVIDERS } from '@/lib/session-activity-policy';
import { directoryResolutionProject } from '@/lib/session-metadata/project';
import { resolveMetadataProjectDirectory } from '@/lib/session-metadata/resolve';
import { deleteBrainHistory } from '@/lib/perspectives/history';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function projectFromInventory(engine: Engine, snapshot: SessionCatalogSnapshot, slug: string): Project | null {
  const engineProject = engine.listProjects().find((candidate) => candidate.slug === slug);
  return mergeSessionCatalogProjectInventory(slug, engineProject, snapshot.rows.filter((row) => row.slug === slug));
}

async function projectContext(provider: string | null, slug: string) {
  const normalizedProvider = normalizeEngineKind(provider);
  if (!normalizedProvider) throw new ProjectSessionsError('A valid local provider is required.');
  const engine = getEngine(normalizedProvider);
  const snapshot = await refreshSessionCatalogAfterMutation(normalizedProvider);
  const project = projectFromInventory(engine, snapshot, slug);
  if (!project) throw new ProjectSessionsError('The project is no longer available.', 404);
  return { engine, project, provider: normalizedProvider };
}

function remainingProjectSessions(engine: Engine, snapshot: SessionCatalogSnapshot | null, slug: string): string[] | null {
  if (!snapshot) return null;
  try {
    return projectFromInventory(engine, snapshot, slug)?.sessions.map((session) => session.sessionId) ?? [];
  } catch {
    return null;
  }
}

/** Rows a sidebar folder delete leaves alone because the user moved them to another group. */
function keptSessionIds(value: unknown): Set<string> {
  if (value === undefined) return new Set();
  if (!Array.isArray(value) || value.length > 50_000 || !value.every((id) => typeof id === 'string' && id.length > 0)) {
    throw new ProjectSessionsError('`keepSessionIds` must be a list of session ids.');
  }
  return new Set(value);
}

function errorResponse(error: unknown) {
  const status = error instanceof ProjectSessionsError ? error.status : 500;
  const message = error instanceof Error ? error.message : 'Could not resolve the project.';
  return NextResponse.json({ error: message }, { status });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const provider = new URL(req.url).searchParams.get('provider');
    const normalizedProvider = normalizeEngineKind(provider);
    if (!normalizedProvider) throw new ProjectSessionsError('A valid local provider is required.');
    const engine = getEngine(normalizedProvider);
    const project = directoryResolutionProject(engine, slug);
    if (!project) throw new ProjectSessionsError('The project is no longer available.', 404);
    const resolution = resolveMetadataProjectDirectory(engine, slug, { project });
    if (resolution.kind === 'resolved') {
      return NextResponse.json({ cwd: resolution.cwd, ...(resolution.relocatedFrom ? { relocatedFrom: resolution.relocatedFrom } : {}) });
    }
    // Existing candidates let the client offer a one-click choice instead of a dead end.
    if (resolution.kind === 'conflict') {
      return NextResponse.json({
        error: 'This project spans more than one working directory.',
        reason: 'conflict',
        candidates: resolution.candidates,
      }, { status: 409 });
    }
    if (resolution.kind === 'missing') {
      return NextResponse.json({
        error: 'The project folder no longer exists and could not be found elsewhere.',
        reason: 'missing',
        missing: resolution.missing,
      }, { status: 409 });
    }
    throw new ProjectSessionsError('This project does not resolve to one working directory.', 409);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const { slug } = await params;
    const provider = new URL(req.url).searchParams.get('provider');
    const body = await req.json().catch(() => ({}));
    if (body.confirm !== 'delete-project-sessions') {
      throw new ProjectSessionsError('Explicit folder-deletion confirmation is required.');
    }

    const kept = keptSessionIds(body.keepSessionIds);
    const context = await projectContext(provider, slug);
    const doomed = context.project.sessions.filter((session) => !kept.has(session.sessionId));
    const sessionIds = new Set(doomed.map((session) => session.sessionId));
    const persistedActive = PERSISTED_ACTIVE_TURN_PROVIDERS[context.provider]
      && doomed.some((session) => {
        try {
          return context.engine.readSession(slug, session.sessionId).activeTurn === true;
        } catch {
          return false;
        }
      });
    if (hasActiveTurnForSessions(context.provider, sessionIds) || persistedActive) {
      throw new ProjectSessionsError('Stop the active session in this folder before deleting it.', 409);
    }

    const { deleted, failed } = deleteProjectSessions(context.engine, { ...context.project, sessions: doomed });
    for (const sessionId of deleted) {
      try {
        deleteBrainHistory({ provider: context.provider, providerHomeKey: sessionCatalogHomeIdentity(context.provider), sessionId });
      } catch {
        failed.push({ sessionId, error: 'The conversation was deleted, but its Brain history could not be removed.' });
      }
    }
    clearSubagentServerCaches();
    const snapshot = await bestEffortRefreshSessionCatalogAfterMutation(context.provider);
    const remainingSessionIds = remainingProjectSessions(context.engine, snapshot, slug);
    const projectEmpty = remainingSessionIds?.length === 0;
    try { pruneDeletedProjectDisplayNames(context.provider, slug, deleted, projectEmpty); }
    catch { /* Provider deletion already succeeded; stale display names are harmless. */ }
    try { pruneSessionPins(context.provider, slug, projectEmpty ? 'all' : deleted); }
    catch { /* A stale pin never renders once its session is gone. */ }
    // Rows moved to another sidebar group outlive the project, not its pin.
    if (remainingSessionIds?.every((sessionId) => kept.has(sessionId))) {
      try { pruneProjectPin(context.provider, slug); }
      catch { /* Provider deletion already succeeded; a dormant project pin is harmless. */ }
      try { pruneProjectTagAssignment(context.provider, slug); }
      catch { /* Provider deletion already succeeded; a dormant folder tag is harmless. */ }
    }
    return NextResponse.json({
      ok: true,
      deleted: deleted.length,
      deletedSessionIds: deleted,
      ...(remainingSessionIds ? { remainingSessionIds } : {}),
      failed,
      refreshed: snapshot !== null,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

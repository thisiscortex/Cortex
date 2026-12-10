import { NextResponse } from 'next/server';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import { DisplayNameError, normalizeDisplayName } from '@/lib/display-names';
import { bestEffortRefreshSessionCatalogAfterMutation, sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { sessionResponseCache, sessionResponseIdentity } from '@/lib/session-transcripts/response-cache';
import { renameSession } from '@/lib/session-rename';
import { SESSION_RENAME_CAN_RESET } from '@/lib/session-rename-capabilities';
import { assertSessionCanRename, sessionRenameResetError } from '@/lib/session-rename-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  try {
    const { slug, sessionId } = await params;
    const body = await req.json();
    const provider = normalizeEngineKind(body?.provider);
    if (!provider) throw new DisplayNameError('A valid local provider is required.');
    const name = normalizeDisplayName(body?.name);
    if (!name && !SESSION_RENAME_CAN_RESET[provider]) {
      throw sessionRenameResetError(provider);
    }
    const engine = getEngine(provider);
    assertSessionCanRename({ provider, slug, sessionId, engine });
    await renameSession({ provider, slug, sessionId, name });
    sessionResponseCache().invalidate(sessionResponseIdentity(provider, sessionCatalogHomeIdentity(provider), slug, sessionId));
    const snapshot = await bestEffortRefreshSessionCatalogAfterMutation(provider);
    const row = snapshot?.rows.find((candidate) => candidate.slug === slug && candidate.sessionId === sessionId);
    return NextResponse.json({
      name,
      title: row?.title ?? name,
      derivedTitle: row?.derivedTitle ?? null,
      refreshed: snapshot !== null,
    });
  } catch (error) {
    const status = error instanceof DisplayNameError
      ? 400
      : typeof (error as { status?: unknown })?.status === 'number'
        ? (error as { status: number }).status
        : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not rename the session.' }, { status });
  }
}

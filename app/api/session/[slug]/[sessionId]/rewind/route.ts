import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { scheduleSessionCatalogRefresh, sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { sessionResponseCache, sessionResponseIdentity } from '@/lib/session-transcripts/response-cache';
import { rewindSession, SessionRewindError } from '@/lib/session-rewind/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Remove the selected user message and every later turn from the session. When
 * that message is the session's only one nothing changes (`mode: "restart"`):
 * the renderer opens a fresh draft and deletes this session after it sends.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  try {
    const { slug, sessionId } = await params;
    const body = await req.json().catch(() => null);
    const provider = normalizeEngineKind(body?.provider);
    if (!provider) throw new SessionRewindError('invalid', 'A valid local provider is required.');
    const result = await rewindSession({ provider, slug, sessionId, selection: body?.selection });
    sessionResponseCache().invalidate(sessionResponseIdentity(provider, sessionCatalogHomeIdentity(provider), slug, sessionId));
    // The row's title is unchanged; refresh ordering without delaying the reply.
    scheduleSessionCatalogRefresh(provider);
    return NextResponse.json(result);
  } catch (error) {
    const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 500;
    const code = error instanceof SessionRewindError ? error.code : undefined;
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not rewind the conversation.', code }, { status });
  }
}

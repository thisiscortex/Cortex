import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { moveSessionPin, readSessionPins, SessionPinError, setSessionPinned } from '@/lib/session-pins';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function errorResponse(error: unknown, fallback: string) {
  const status = error instanceof SessionPinError ? 400 : 500;
  return NextResponse.json({ error: error instanceof Error ? error.message : fallback }, { status });
}

/** GET /api/session-pins?provider=codex → { pins: [{ slug, sessionId }] } in display order. */
export async function GET(req: Request) {
  const provider = normalizeEngineKind(new URL(req.url).searchParams.get('provider'));
  if (!provider) return NextResponse.json({ error: 'A valid local provider is required.' }, { status: 400 });
  try {
    return NextResponse.json({ pins: readSessionPins(provider) });
  } catch (error) {
    return errorResponse(error, 'Could not read pinned sessions.');
  }
}

/**
 * PUT { provider, slug, sessionId, pinned: boolean } pins or unpins.
 * PUT { provider, slug, sessionId, before: { slug, sessionId } | null } reorders a pinned session.
 */
export async function PUT(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const provider = normalizeEngineKind(body?.provider);
    if (!provider) throw new SessionPinError('A valid local provider is required.');
    if (typeof body?.pinned === 'boolean') {
      return NextResponse.json({ pins: setSessionPinned(provider, body.slug, body.sessionId, body.pinned) });
    }
    if (body && 'before' in body) {
      const before = body.before === null ? null : { slug: body.before?.slug, sessionId: body.before?.sessionId };
      return NextResponse.json({ pins: moveSessionPin(provider, body.slug, body.sessionId, before) });
    }
    throw new SessionPinError('Either `pinned` or `before` is required.');
  } catch (error) {
    return errorResponse(error, 'Could not update pinned sessions.');
  }
}

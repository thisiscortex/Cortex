import { NextResponse } from 'next/server';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { PointerContextHostError } from '@/lib/pointer-context/host';
import { parsePointerContextArguments, resolvePointerContextForTurn } from '@/lib/pointer-context/resolve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 2 * 1024;

function fail(error: PointerContextHostError) {
  return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status, headers });
}

/**
 * pointer_context for the cortex MCP. Bound to the calling turn: the capability
 * must belong to the session running that turn, and the mark returned is the
 * one recorded when that turn's message was sent. (Builder sessions have no
 * cortex MCP; they use /api/builder/pointer-context through cortex_builder.)
 */
export async function POST(request: Request) {
  try {
    const origin = new URL(request.url).origin;
    const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
    const capability = request.headers.get('X-Cortex-Capability') || '';
    const ownerSessionId = internalBrowserCapabilitySessionId(capability, origin);
    const snapshot = turnId ? activeTurnSnapshot(turnId) : null;
    if (!ownerSessionId || !snapshot || snapshot.stopRequested || !snapshot.sessionId || ownerSessionId !== snapshot.sessionId) {
      throw new PointerContextHostError('capability_invalid', 'pointer_context requires an active typed Cortex session turn.', 403);
    }
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new PointerContextHostError('request_too_large', 'Request is too large.', 413);
    let body: unknown;
    try { body = text ? JSON.parse(text) : undefined; } catch { throw new PointerContextHostError('invalid_json', 'Invalid JSON.', 400); }
    const result = await resolvePointerContextForTurn(
      { provider: snapshot.provider, slug: snapshot.slug, sessionId: snapshot.sessionId, startedAt: snapshot.startedAt },
      parsePointerContextArguments(body),
    );
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof PointerContextHostError) return fail(error);
    console.error('[pointer-context] route failed:', error);
    return fail(new PointerContextHostError('internal_error', 'Pointer context failed.', 500));
  }
}

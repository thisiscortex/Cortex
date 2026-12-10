import { NextResponse } from 'next/server';
import { isMcpRequest } from '@/lib/builder/guard';
import { activeUserTurnsSnapshot } from '@/lib/turn-control-registry';
import { PointerContextHostError } from '@/lib/pointer-context/host';
import { parsePointerContextArguments, resolvePointerContextForTurn, turnIsBuilderSession } from '@/lib/pointer-context/resolve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 2 * 1024;

/**
 * pointer_context for the cortex_builder MCP. Builder turns run on the
 * "builder" capability surface, which has no cortex MCP, so the tool lives
 * here. The Builder MCP process belongs to a session, not a turn: the turn
 * asking is the newest running user turn in a Builder session.
 */
export async function POST(request: Request) {
  try {
    if (!isMcpRequest(request)) {
      throw new PointerContextHostError('forbidden', 'pointer_context is available only to the Builder MCP.', 403);
    }
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new PointerContextHostError('request_too_large', 'Request is too large.', 413);
    let body: unknown;
    try { body = text ? JSON.parse(text) : undefined; } catch { throw new PointerContextHostError('invalid_json', 'Invalid JSON.', 400); }
    const args = parsePointerContextArguments(body);
    const turn = activeUserTurnsSnapshot().find(turnIsBuilderSession);
    if (!turn) throw new PointerContextHostError('no_turn', 'No running Builder turn was found for this request.');
    return NextResponse.json(await resolvePointerContextForTurn(turn, args), { headers });
  } catch (error) {
    if (error instanceof PointerContextHostError) {
      return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status, headers });
    }
    console.error('[pointer-context] builder route failed:', error);
    return NextResponse.json({ ok: false, code: 'internal_error', error: 'Pointer context failed.' }, { status: 500, headers });
  }
}

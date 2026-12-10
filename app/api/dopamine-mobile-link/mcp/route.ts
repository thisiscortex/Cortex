import { NextResponse } from 'next/server';
import { approvalTurnSessionId } from '@/lib/approval-registry';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import {
  DopamineLinkMcpError,
  isDopamineLinkTool,
  runDopamineLinkTool,
} from '@/lib/dopamine-mobile-link/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_REQUEST_BYTES = 2048;
const HEADERS = { 'Cache-Control': 'no-store' };

async function boundedBody(request: Request): Promise<{ tool?: unknown; arguments?: unknown }> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new DopamineLinkMcpError('invalid_content_type', 'Content-Type must be application/json.', 415);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new DopamineLinkMcpError('invalid_request', 'A JSON body is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new DopamineLinkMcpError('request_too_large', 'Dopamine link request is too large.', 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed;
  } catch {
    throw new DopamineLinkMcpError('invalid_json', 'Invalid JSON request.');
  }
}

export async function POST(request: Request) {
  // The link belongs to the W3I product; other products never expose it.
  if (ACTIVE_PRODUCT_ID !== 'w3i') {
    return NextResponse.json({ ok: false, code: 'unavailable', error: 'Dopamine Mobile is only available in W3I.' }, { status: 404, headers: HEADERS });
  }

  // Same authority as the App Store lifecycle tools: a capability minted for this session plus
  // an active, not-stopping turn of that same session.
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const origin = new URL(request.url).origin;
  const sessionId = internalBrowserCapabilitySessionId(capability, origin);
  const turn = sessionId && approvalTurnSessionId(turnId) === sessionId ? activeTurnSnapshot(turnId) : null;
  if (!turn || turn.stopRequested) {
    return NextResponse.json(
      { ok: false, code: 'dopamine_link_capability_invalid', error: 'Dopamine Mobile tools require an active, authorized turn.' },
      { status: 403, headers: HEADERS },
    );
  }

  try {
    const body = await boundedBody(request);
    const unsupported = Object.keys(body).find((key) => key !== 'tool' && key !== 'arguments');
    if (unsupported) throw new DopamineLinkMcpError('invalid_request', `Request field is not supported: ${unsupported}`);
    if (!isDopamineLinkTool(body.tool)) throw new DopamineLinkMcpError('unsupported_tool', 'Unsupported Dopamine Mobile tool.');
    const args = body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
      ? body.arguments as Record<string, unknown>
      : {};
    return NextResponse.json({ ok: true, ...(await runDopamineLinkTool(body.tool, args)) }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof DopamineLinkMcpError) {
      return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status, headers: HEADERS });
    }
    // Never echo unexpected error text: it could carry request details.
    return NextResponse.json({ ok: false, code: 'dopamine_link_failed', error: 'The Dopamine Mobile request could not be completed.' }, { status: 502, headers: HEADERS });
  }
}

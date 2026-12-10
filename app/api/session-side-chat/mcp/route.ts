import { NextResponse } from 'next/server';
import { isActiveAuthorizedTurn } from '@/lib/cortex-turn-authority';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { reportServerError } from '@/lib/observability/server';
import { runSideChatAgentTool, SideChatAgentError, validateSideChatAgentTool } from '@/lib/session-side-chat/agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

async function boundedBody(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new SideChatAgentError('invalid_content_type', 'Content-Type must be application/json.', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new SideChatAgentError('invalid_request', 'A JSON body is required.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 65_536) { await reader.cancel(); throw new SideChatAgentError('request_too_large', 'Side chat request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new SideChatAgentError('invalid_json', 'Invalid JSON.'); }
}

/** The Cortex MCP `side_chat_*` tools; only an active authorized turn (typed or voice) may call them. */
export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const sessionId = internalBrowserCapabilitySessionId(capability, origin);
  // Typed turns and realtime voice executor turns (whose approval id spans the call).
  const isActive = () => !!sessionId && isActiveAuthorizedTurn(turnId, sessionId);
  if (!sessionId || !isActive()) return NextResponse.json({ ok: false, code: 'side_chat_capability_invalid', error: 'Side chat tools require an active authorized Cortex turn.' }, { status: 403, headers });

  try {
    const { tool, args } = validateSideChatAgentTool(await boundedBody(request));
    const result = await runSideChatAgentTool(tool, args);
    if (Buffer.byteLength(JSON.stringify(result)) > 128 * 1024) throw new SideChatAgentError('response_too_large', 'The side chat readback exceeds the MCP response budget.', 413);
    return NextResponse.json({ ok: true, ...result }, { headers });
  } catch (error) {
    if (!(error instanceof SideChatAgentError)) {
      reportServerError(error, { operation: 'request', route: '/api/session-side-chat/mcp', method: 'POST', category: 'operational' });
    }
    return NextResponse.json({
      ok: false,
      code: error instanceof SideChatAgentError ? error.code : 'side_chat_tool_failed',
      error: error instanceof SideChatAgentError ? error.message : 'The side chat request failed.',
    }, { status: error instanceof SideChatAgentError ? error.status : 502, headers });
  }
}

import { NextResponse } from 'next/server';
import { isActiveAuthorizedTurn } from '@/lib/cortex-turn-authority';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { reportServerError } from '@/lib/observability/server';
import { delegatedChild } from '@/lib/session-delegation/children';
import { isMessengerReadTool, MessengerToolError, validateMessengerTool } from '@/lib/messenger-tools/contract';
import { runMessengerTool } from '@/lib/messenger-tools/run';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

async function boundedBody(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new MessengerToolError('invalid_content_type', 'Content-Type must be application/json.', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new MessengerToolError('invalid_request', 'A JSON body is required.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 196_608) { await reader.cancel(); throw new MessengerToolError('request_too_large', 'Messenger tool request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new MessengerToolError('invalid_json', 'Invalid JSON.'); }
}

/** The Cortex MCP messenger tools (WhatsApp, Telegram, Remote Resume, Accountant); active authorized turns only. */
export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const sessionId = internalBrowserCapabilitySessionId(capability, origin);
  const isActive = () => !!sessionId && isActiveAuthorizedTurn(turnId, sessionId);
  if (!sessionId || !isActive()) {
    return NextResponse.json({ ok: false, code: 'messenger_capability_invalid', error: 'Messenger tools require an active authorized Cortex turn.' }, { status: 403, headers });
  }

  try {
    const { tool, args } = validateMessengerTool(await boundedBody(request));
    if (delegatedChild(turnId) && !isMessengerReadTool(tool)) {
      throw new MessengerToolError('subagent_tool_forbidden', 'A delegated subagent may not change messenger settings. Ask the parent agent.', 403);
    }
    const result = await runMessengerTool({ origin, turnId, sessionId, isActive }, tool, args);
    if (!isActive()) throw new MessengerToolError('turn_ended', 'The authorizing turn ended.', 403);
    if (Buffer.byteLength(JSON.stringify(result)) > 128 * 1024) throw new MessengerToolError('response_too_large', 'The readback exceeds the MCP response budget.', 413);
    return NextResponse.json({ ok: true, ...result }, { headers });
  } catch (error) {
    if (!(error instanceof MessengerToolError)) {
      reportServerError(error, { operation: 'request', route: '/api/messenger-tools/mcp', method: 'POST', category: 'operational' });
    }
    return NextResponse.json({
      ok: false,
      code: error instanceof MessengerToolError ? error.code : 'messenger_tool_failed',
      error: error instanceof MessengerToolError ? error.message : 'The messenger tool request failed.',
    }, { status: error instanceof MessengerToolError ? error.status : 502, headers });
  }
}

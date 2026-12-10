import { NextResponse } from 'next/server';
import { isActiveAuthorizedTurn } from '@/lib/cortex-turn-authority';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { ConversationMcpError, MUTATIONS, UI_ACTIONS, validateConversationTool } from '@/lib/conversation-mcp/contract';
import { readConversationTool } from '@/lib/conversation-mcp/read';
import { readConversationOperation, startConversationOperation } from '@/lib/conversation-mcp/operations';
import { openConversationSession } from '@/lib/conversation-mcp/open';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
async function boundedBody(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new ConversationMcpError('invalid_content_type', 'Content-Type must be application/json.', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new ConversationMcpError('invalid_request', 'A JSON body is required.');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 16384) { await reader.cancel(); throw new ConversationMcpError('request_too_large', 'Conversation request is too large.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ConversationMcpError('invalid_json', 'Invalid JSON.'); }
}
export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const sessionId = internalBrowserCapabilitySessionId(capability, origin);
  const isActive = () => !!sessionId && isActiveAuthorizedTurn(turnId, sessionId);
  if (!sessionId || !isActive()) return NextResponse.json({ ok: false, code: 'conversation_capability_invalid', error: 'Conversation tools require an active authorized Cortex turn.' }, { status: 403, headers });
  try {
    const { tool, args } = validateConversationTool(await boundedBody(request));
    if (!isActive()) throw new ConversationMcpError('turn_ended', 'The authorizing turn ended.', 403);
    const authority = { origin, turnId, sessionId, isActive };
    const result = MUTATIONS.has(tool) ? startConversationOperation(authority, tool, args)
      : UI_ACTIONS.has(tool) ? await openConversationSession(args)
      : tool === 'conversation_operation_status' ? await readConversationOperation(authority, args)
        : await readConversationTool(origin, tool, args);
    if (!isActive()) throw new ConversationMcpError('turn_ended', 'The authorizing turn ended. A dispatched operation may still have completed; inspect its receipt in a new turn.', 403);
    if (Buffer.byteLength(JSON.stringify(result)) > 128 * 1024) throw new ConversationMcpError('response_too_large', 'The readback exceeds the MCP response budget. Use a smaller page.', 413);
    return NextResponse.json({ ok: true, ...result }, { headers });
  } catch (error) {
    return NextResponse.json({ ok: false, code: error instanceof ConversationMcpError ? error.code : 'conversation_tool_failed',
      error: error instanceof ConversationMcpError ? error.message : 'The conversation request failed.',
      ...(error instanceof ConversationMcpError ? error.details : {}) },
    { status: error instanceof ConversationMcpError ? error.status : 502, headers });
  }
}

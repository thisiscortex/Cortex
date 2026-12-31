import { NextResponse } from 'next/server';
import { authorizedTurnSnapshot, realtimeCallSessionId } from '@/lib/cortex-turn-authority';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { MiniAppAgentError, parseMiniAppTool } from '@/lib/mini-app-agent/contract';
import { runMiniAppTool } from '@/lib/mini-app-agent/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 600;
const MAX_REQUEST_CHARS = 8_192;

/** The mini_app_* tools. Only the cortex MCP of a live turn holds the capability this checks. */
export async function POST(request: Request) {
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const owner = internalBrowserCapabilitySessionId(capability, new URL(request.url).origin);
  // A voice call opened on a new chat moves to the provider's session; its worker keeps the earlier capability.
  const sessionId = (owner && realtimeCallSessionId(turnId, owner)) || owner;
  const live = () => (sessionId ? authorizedTurnSnapshot(turnId, sessionId, { allowSubagent: true }) : null);
  const headers = { 'Cache-Control': 'no-store' };
  const turn = live();
  if (!turn || !sessionId) {
    return NextResponse.json({ ok: false, code: 'mini_app_capability_invalid', error: 'Mini app tools require an active, authorized Cortex turn.' }, { status: 403, headers });
  }
  try {
    const raw = await request.text();
    if (raw.length > MAX_REQUEST_CHARS) throw new MiniAppAgentError('request_too_large', 'The request is too large.', 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new MiniAppAgentError('invalid_json', 'Invalid JSON request.'); }
    const { tool, args } = parseMiniAppTool(body);
    const result = await runMiniAppTool({
      turnId, sessionId, provider: turn.provider, slug: turn.slug, providerSessionId: turn.sessionId, isActive: () => !!live(),
    }, tool, args);
    return NextResponse.json({ ok: true, ...(result as object) }, { headers });
  } catch (error) {
    return error instanceof MiniAppAgentError
      ? NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: error.status, headers })
      : NextResponse.json({ ok: false, code: 'mini_app_tool_failed', error: 'The mini app request could not be completed.' }, { status: 500, headers });
  }
}

import { NextResponse } from 'next/server';
import { decideSideChatTool } from '@/scripts/side-chat-guard/policy.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Claude CLI HTTP PreToolUse hook for session side chats. A non-2xx or transport
// error is non-blocking in the CLI, so every failure must answer 200 + deny.
export async function POST(req: Request) {
  const url = new URL(req.url);
  if (!isLocalRequest(url)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  let result: { decision: 'allow' | 'deny'; reason: string };
  try {
    const body = await req.json().catch(() => ({}));
    result = decideSideChatTool({
      toolName: String(body.tool_name || body.toolName || ''),
      toolInput: body.tool_input || body.toolInput || {},
      root: url.searchParams.get('root') || '',
    });
  } catch (e) {
    result = { decision: 'deny', reason: e instanceof Error ? e.message : 'Side chat guard failed.' };
  }
  return NextResponse.json({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: result.decision,
      permissionDecisionReason: result.reason,
    },
  });
}

function isLocalRequest(url: URL): boolean {
  const host = url.hostname;
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}

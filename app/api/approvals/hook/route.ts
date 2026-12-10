import { NextResponse } from 'next/server';
import { requestApproval } from '@/lib/approval-registry';
import { approvalFromClaudeTool } from '@/lib/approval-from-claude-tool';
import { decideApprovalHook } from '@/lib/approval-hook-policy';
import { isCodexAppApprovalReference, resolveCodexAppApprovalReference } from '@/lib/codex-session-leases';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Claude CLI HTTP PreToolUse hook. A non-2xx or transport error is non-blocking
// in the CLI (the tool would run), so every failure here must answer 200 + deny.
export async function POST(req: Request) {
  const url = new URL(req.url);
  if (!isLocalRequest(url)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  try {
    const body = await req.json().catch(() => ({}));
    const turnParam = url.searchParams.get('turnId') || '';
    // A Claude session's hook URL holds a lease reference: it stands for the turn
    // running now, and with none running the tool is denied like a finished turn's.
    const turnId = isCodexAppApprovalReference(turnParam) ? resolveCodexAppApprovalReference(turnParam) ?? '' : turnParam;
    const toolName = typeof body.tool_name === 'string' ? body.tool_name : '';
    const toolInput = body.tool_input && typeof body.tool_input === 'object' && !Array.isArray(body.tool_input) ? body.tool_input : {};
    const cwd = typeof body.cwd === 'string' && body.cwd ? body.cwd : process.cwd();
    const verdict = decideApprovalHook(toolName, toolInput, cwd, url.searchParams.get('mode'));
    if (verdict !== 'ask') return decision(verdict);
    if (!turnId) throw new Error('Approval hook is missing turnId.');
    const answer = await requestApproval(turnId, approvalFromClaudeTool(toolName, toolInput, cwd, url.origin), { signal: req.signal });
    return decision(answer === 'allow' || answer === 'allow_always' ? 'allow' : 'deny');
  } catch (e) {
    return decision('deny', e instanceof Error ? e.message : 'Approval hook failed.');
  }
}

function decision(permissionDecision: 'allow' | 'deny', reason?: string) {
  return NextResponse.json({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision,
      permissionDecisionReason: reason || (permissionDecision === 'allow' ? 'Allowed by cortex approval policy.' : 'Denied by user.'),
    },
  });
}

function isLocalRequest(url: URL): boolean {
  const host = url.hostname;
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}

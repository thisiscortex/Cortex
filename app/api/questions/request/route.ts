import { NextResponse } from 'next/server';
import { requestUserQuestion } from '@/lib/approval-registry';
import { parseAskUserQuestions } from '@/lib/ask-user-question';
import { isCodexSessionLease, resolveCodexLeaseTurn } from '@/lib/codex-session-leases';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Loopback-only bridge used by the per-turn or leased cortex_context MCP server. */
export async function POST(req: Request) {
  if (!isLocalRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const parsed = await req.json().catch(() => ({}));
  const body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  // A leased Codex session process names the calling thread and provider
  // turn; only the Cortex turn running that provider turn may ask.
  const turnId = isCodexSessionLease(body.lease)
    ? resolveCodexLeaseTurn({
      lease: body.lease,
      threadId: typeof body.threadId === 'string' ? body.threadId : '',
      providerTurnId: typeof body.providerTurnId === 'string' ? body.providerTurnId : '',
    }) ?? ''
    : typeof body.turnId === 'string' ? body.turnId : '';
  const questions = parseAskUserQuestions(body);
  if (!turnId || !questions) return NextResponse.json({ error: 'Invalid question request' }, { status: 400 });

  // This signal belongs to the blocking MCP caller, not the renderer's owner
  // stream. If that caller disappears, its exact question must settle so the
  // UI does not retain an answer card that no provider can receive.
  const answers = await requestUserQuestion(turnId, questions, req.signal);
  return NextResponse.json({ answers });
}

function isLocalRequest(req: Request): boolean {
  const host = new URL(req.url).hostname;
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.');
}

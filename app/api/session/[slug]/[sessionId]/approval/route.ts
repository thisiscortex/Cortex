import { NextResponse } from 'next/server';
import { resolveApprovalUiDecision, resolveQuestionAnswers } from '@/lib/approval-registry';
import type { ApprovalUiDecision } from '@/lib/engines/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DECISIONS = new Set<ApprovalUiDecision>(['allow', 'allow_always', 'approve_all', 'allow_session_injections', 'deny', 'reply_in_chat']);

export async function POST(req: Request) {
  const parsed = await req.json().catch(() => ({}));
  const body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  const id = typeof body.id === 'string' ? body.id : '';
  const decision = typeof body.decision === 'string' ? body.decision : '';

  if (Object.prototype.hasOwnProperty.call(body, 'answers')) {
    if (!id) return NextResponse.json({ error: 'Invalid question answers' }, { status: 400 });
    const result = resolveQuestionAnswers(id, body.answers);
    if (result === 'invalid') return NextResponse.json({ error: 'Invalid question answers' }, { status: 400 });
    return NextResponse.json({ ok: result === 'resolved' });
  }

  if (!id || !DECISIONS.has(decision as ApprovalUiDecision)) {
    return NextResponse.json({ error: 'Invalid approval decision' }, { status: 400 });
  }

  const ok = resolveApprovalUiDecision(id, decision as ApprovalUiDecision);
  return NextResponse.json({ ok });
}

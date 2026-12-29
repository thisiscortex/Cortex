import { NextResponse } from 'next/server';
import { reportClaudeVoiceTask } from '@/lib/voice/claude-native/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const handle = typeof body.handle === 'string' ? body.handle : '';
  const taskId = typeof body.taskId === 'string' ? body.taskId : '';
  const text = typeof body.text === 'string' ? body.text : '';
  const outcome = body.outcome === 'done' || body.outcome === 'failed' || body.outcome === 'stopped'
    ? body.outcome
    : null;
  if (!handle || !taskId) return NextResponse.json({ error: 'handle and taskId are required' }, { status: 400 });
  const sent = reportClaudeVoiceTask(handle, outcome
    ? { kind: 'result', taskId, outcome, text }
    : { kind: 'status', taskId, text });
  return NextResponse.json({ ok: sent });
}

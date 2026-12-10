import { NextResponse } from 'next/server';
import { appendRealtimeText, enqueueRealtimeApprovalNotice, enqueueRealtimeRecoveryNotice } from '@/lib/voice/codex-realtime-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_TEXT_BYTES = 8 * 1024;
const ROLES = new Set(['user', 'assistant', 'developer']);

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const mode = body.mode === 'notice' || body.mode === 'text' ? body.mode : null;
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const role = typeof body.role === 'string' ? body.role : 'user';
  const notice = body.notice === 'approval' || body.notice === 'recovery' ? body.notice : null;
  const locale = 'en' as const;
  if (
    !sessionId
    || !mode
    || (mode === 'text' && (!text || Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES || !ROLES.has(role)))
    || (mode === 'notice' && !notice)
  ) {
    return NextResponse.json({ error: 'Invalid realtime append request' }, { status: 400 });
  }

  try {
    if (mode === 'notice') {
      if (notice === 'recovery') await enqueueRealtimeRecoveryNotice(sessionId, locale);
      else await enqueueRealtimeApprovalNotice(sessionId, locale);
    }
    else await appendRealtimeText(sessionId, role as 'user' | 'assistant' | 'developer', text);
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not append to Codex realtime voice' }, { status: error?.status || 502 });
  }
}

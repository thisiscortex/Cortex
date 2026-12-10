import { NextResponse } from 'next/server';
import { requestRealtimeRecovery } from '@/lib/voice/codex-realtime-session';
import { isVoiceTurnStall } from '@/lib/voice/realtime-turn-health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !['sessionId', 'reason'].includes(key))
    || typeof body.sessionId !== 'string' || !body.sessionId || body.sessionId.length > 512
    || !isVoiceTurnStall(body.reason)) {
    return NextResponse.json({ error: 'Invalid voice recovery request' }, { status: 400 });
  }
  const status = requestRealtimeRecovery(body.sessionId, body.reason);
  return NextResponse.json({ status }, { status: status === 'recovering' ? 200 : status === 'busy' ? 409 : 404 });
}

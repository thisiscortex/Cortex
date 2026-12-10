import { NextResponse } from 'next/server';
import { acknowledgeRealtimePlaybackReady } from '@/lib/voice/codex-realtime-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !['sessionId', 'token'].includes(key))
    || typeof body.sessionId !== 'string' || !body.sessionId || body.sessionId.length > 512
    || typeof body.token !== 'string' || !/^[0-9a-f-]{36}$/.test(body.token)) {
    return NextResponse.json({ error: 'Invalid playback acknowledgement' }, { status: 400 });
  }
  return acknowledgeRealtimePlaybackReady(body.sessionId, body.token)
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: 'Playback acknowledgement expired' }, { status: 409 });
}

import { NextResponse } from 'next/server';
import { recordRealtimeResponseDiagnostic } from '@/lib/voice/codex-realtime-session';
import { isRealtimeResponseDiagnostic } from '@/lib/voice/realtime-response-diagnostic';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some((key) => !['sessionId', 'diagnostic'].includes(key))
    || typeof body.sessionId !== 'string' || !body.sessionId || body.sessionId.length > 512
    || !isRealtimeResponseDiagnostic(body.diagnostic)) {
    return NextResponse.json({ error: 'Invalid response diagnostic' }, { status: 400 });
  }
  const accepted = recordRealtimeResponseDiagnostic(
    body.sessionId,
    body.diagnostic,
  );
  return accepted
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: 'No active ordinary voice session' }, { status: 404 });
}

import { NextResponse } from 'next/server';
import { appendInstallLog } from '@/lib/install-log';
import {
  publishRealtimeAudioControl,
  REALTIME_AUDIO_ACTIONS,
  type RealtimeAudioAction,
} from '@/lib/voice/codex-realtime-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const action = typeof body.action === 'string' ? body.action as RealtimeAudioAction : null;
  if (!sessionId || !action || !REALTIME_AUDIO_ACTIONS.includes(action)) {
    return NextResponse.json({ error: 'sessionId and a supported audio action are required' }, { status: 400 });
  }
  const accepted = publishRealtimeAudioControl(sessionId, action);
  appendInstallLog(
    'voice-realtime',
    'voice',
    `audio-control source=cortex-mcp action=${action} accepted=${accepted}`,
  );
  if (!accepted) {
    return NextResponse.json({ error: 'The realtime voice call is no longer active' }, { status: 404 });
  }
  return NextResponse.json({ ok: true, action });
}

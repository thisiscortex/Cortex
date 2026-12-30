import { NextResponse } from 'next/server';
import { stopClaudeBusinessCall } from '@/lib/local-concierge/claude-call';
import { stopRealtimeSession } from '@/lib/voice/codex-realtime-session';
import { releaseBusinessCallRealtimeDeviceMediaForRealtimeStart } from '@/lib/local-concierge/business-realtime-media';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const startAttemptId = typeof body.startAttemptId === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(body.startAttemptId.trim())
    ? body.startAttemptId.trim()
    : undefined;
  // Set when the renderer stops the call because the user left its
  // conversation: delegated work already running there finishes on its own.
  const keepExecutorTurn = body.keepExecutorTurn === true;
  if (!sessionId) return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
  // The owning session unregisters its generation-specific approval turn while
  // disposing. Do not synthesize a session-scoped id here: overlapping calls
  // intentionally have distinct approval generations.
  stopClaudeBusinessCall(sessionId, startAttemptId);
  const stopped = await stopRealtimeSession(sessionId, { startAttemptId, keepExecutorTurn });
  // This is idempotent and intentionally happens after the renderer's
  // mute-first cleanup. A normal voice stop has no matching grant, so it can
  // never alter a physical/default audio device.
  const callMediaReleased = releaseBusinessCallRealtimeDeviceMediaForRealtimeStart({ sessionId, startAttemptId });
  return NextResponse.json({ ok: true, ...stopped, ...(callMediaReleased ? { callMediaReleased: true } : {}) });
}

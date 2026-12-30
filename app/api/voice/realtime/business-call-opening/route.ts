import { NextResponse } from 'next/server';
import { requestClaudeBusinessCallOpening } from '@/lib/local-concierge/claude-call';
import { requestBusinessCallOpening } from '@/lib/voice/codex-realtime-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SESSION_ID_CHARS = 512;
const ALLOWED_KEYS = new Set(['sessionId', 'startAttemptId']);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * Release the isolated agent's first response after the host has observed the
 * exact native Phone connection. The body carries only the server-issued
 * realtime handle and start generation; it cannot carry prompt text.
 */
export async function POST(req: Request): Promise<Response> {
  const body = asRecord(await req.json().catch(() => null));
  if (!body || Object.keys(body).some((key) => !ALLOWED_KEYS.has(key))) {
    return NextResponse.json({ error: 'Invalid business-call opening request.' }, { status: 400 });
  }
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const startAttemptId = typeof body.startAttemptId === 'string' ? body.startAttemptId.trim() : '';
  if (
    !sessionId
    || sessionId.length > MAX_SESSION_ID_CHARS
    || !/^[a-zA-Z0-9._:-]{1,128}$/.test(startAttemptId)
  ) {
    return NextResponse.json({ error: 'A realtime session and start generation are required.' }, { status: 400 });
  }

  try {
    if (!requestClaudeBusinessCallOpening(sessionId, startAttemptId)) {
      await requestBusinessCallOpening(sessionId, startAttemptId);
    }
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not start the business-call opening.' },
      { status: error?.status || 502 },
    );
  }
}

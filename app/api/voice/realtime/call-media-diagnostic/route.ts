import { NextResponse } from 'next/server';
import {
  isBusinessCallMediaDiagnosticStage,
  recordBusinessCallMediaDiagnostic,
} from '@/lib/voice/codex-realtime-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SESSION_ID_CHARS = 512;
const MAX_ELAPSED_MS = 60_000;
const ALLOWED_KEYS = new Set([
  'sessionId',
  'startAttemptId',
  'stage',
  'elapsedMs',
  'trackEnabled',
  'trackMuted',
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function optionalBoolean(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === 'boolean';
}

export async function POST(req: Request) {
  const body = asRecord(await req.json().catch(() => null));
  if (!body || Object.keys(body).some((key) => !ALLOWED_KEYS.has(key))) {
    return NextResponse.json({ error: 'Invalid call media diagnostic' }, { status: 400 });
  }
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const startAttemptId = typeof body.startAttemptId === 'string' ? body.startAttemptId.trim() : '';
  const elapsedMs = typeof body.elapsedMs === 'number' && Number.isInteger(body.elapsedMs)
    && body.elapsedMs >= 0 && body.elapsedMs <= MAX_ELAPSED_MS
    ? body.elapsedMs
    : undefined;
  if (
    !sessionId
    || sessionId.length > MAX_SESSION_ID_CHARS
    || !/^[a-zA-Z0-9._:-]{1,128}$/.test(startAttemptId)
    || !isBusinessCallMediaDiagnosticStage(body.stage)
    || (body.elapsedMs !== undefined && elapsedMs === undefined)
    || !optionalBoolean(body.trackEnabled)
    || !optionalBoolean(body.trackMuted)
  ) {
    return NextResponse.json({ error: 'Invalid call media diagnostic' }, { status: 400 });
  }
  const accepted = recordBusinessCallMediaDiagnostic({
    sessionId,
    startAttemptId,
    stage: body.stage,
    ...(elapsedMs !== undefined ? { elapsedMs } : {}),
    ...(typeof body.trackEnabled === 'boolean' ? { trackEnabled: body.trackEnabled } : {}),
    ...(typeof body.trackMuted === 'boolean' ? { trackMuted: body.trackMuted } : {}),
  });
  if (!accepted) {
    return NextResponse.json({ error: 'The realtime business call is no longer active' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

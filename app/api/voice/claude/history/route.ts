import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { appendVoiceHistory } from '@/lib/voice/history-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SAFE_ID = /^[A-Za-z0-9._-]{1,200}$/;

/** Saves what was said on a Claude voice call next to the chat it belongs to. */
export async function POST(req: Request) {
  if (!req.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'application/json is required' }, { status: 415 });
  }
  const body = await req.json().catch(() => ({}));
  const provider = typeof body.provider === 'string' ? normalizeEngineKind(body.provider) : null;
  const slug = typeof body.slug === 'string' ? body.slug : '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
  if (!provider || !SAFE_ID.test(slug) || !SAFE_ID.test(sessionId)
    || typeof body.call !== 'string' || !SAFE_ID.test(body.call) || !Array.isArray(body.lines)) {
    return NextResponse.json({ error: 'provider, slug, sessionId, call and lines are required' }, { status: 400 });
  }
  try {
    for (const line of body.lines.slice(0, 200)) {
      if ((line?.role !== 'user' && line?.role !== 'assistant') || typeof line.text !== 'string' || !SAFE_ID.test(line.id)) continue;
      appendVoiceHistory(provider, slug, sessionId, {
        id: `claude-${body.call}:${line.id}`,
        role: line.role,
        text: line.text.slice(0, 8_000),
        timestamp: typeof line.timestamp === 'number' ? line.timestamp : Date.now(),
      });
    }
  } catch {
    return NextResponse.json({ error: 'Voice history could not be saved.' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

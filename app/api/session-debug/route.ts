import { NextResponse } from 'next/server';
import { readDebugTraces } from '@/lib/session-debug/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

/**
 * Recent provider traffic for the session debug view:
 * `?sessionId=` filters to one session; `?cursors=<traceId>:<seq>,…` returns
 * only entries newer than each trace's cursor; `?limit=` caps the trace count (default 5, max 20). Payloads are already redacted and size-capped.
 */
export async function GET(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Cross-origin requests are not accepted.' }, { status: 403 });
  const url = new URL(req.url);
  const sessionId = url.searchParams.get('sessionId') || undefined;
  const cursors: Record<string, number> = {};
  for (const part of (url.searchParams.get('cursors') || '').split(',').slice(0, 20)) {
    const [id, seq] = part.split(':');
    if (id && Number(seq) > 0) cursors[id] = Number(seq);
  }
  return NextResponse.json({ traces: readDebugTraces({ sessionId, cursors, limit: Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 5)) }) }, { headers: { 'Cache-Control': 'no-store' } });
}

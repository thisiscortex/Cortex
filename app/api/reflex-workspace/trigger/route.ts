import { NextResponse } from 'next/server';
import { isReflexEvent } from '@/lib/reflex-workspace/access';
import { fireReflexEvent } from '@/lib/reflex-workspace/events';
import { REFLEX_TOKEN_HEADER, isReflexToken } from '@/lib/reflex-workspace/trigger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * A channel reports that something happened; only Reflexes connected to that
 * event are woken. Nobody can pick or instruct a Reflex through here.
 */
export async function POST(req: Request) {
  if (!isReflexToken(req.headers.get(REFLEX_TOKEN_HEADER))) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  if (!isReflexEvent(body?.event)) return NextResponse.json({ error: 'Unknown event.' }, { status: 400 });
  const host = req.headers.get('host');
  const origin = host ? `http://${host}` : new URL(req.url).origin;
  const fired = await fireReflexEvent({ event: body.event, from: body.from, name: body.name, text: body.text }, origin);
  return NextResponse.json({ accepted: true, fired }, { status: 202 });
}

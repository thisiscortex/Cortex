import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { SESSION_SIDE_CHAT } from '@/lib/session-side-chat/capabilities';
import { pollSideChatFeed, setSideChatClientTarget } from '@/lib/session-side-chat/feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SLUG = /^[^\0]{1,512}$/;
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,200}$/;
const MODEL = /^[A-Za-z0-9_.:/[\]-]{1,120}$/;
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const headers = { 'Cache-Control': 'no-store' };

/**
 * One poll of this window's agent-driven side chat actions
 * (`SideChatFeedEvent`) → `{ seq, known, events }`. Pass the returned `seq` as
 * `after` next time; the first poll (no `after`) returns no events.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const clientId = params.get('clientId') || '';
  if (!CLIENT_ID.test(clientId)) return NextResponse.json({ error: 'A clientId is required.', code: 'invalid' }, { status: 400, headers });
  const rawAfter = params.get('after');
  const after = rawAfter !== null && /^\d{1,15}$/.test(rawAfter) ? Number(rawAfter) : null;
  return NextResponse.json(pollSideChatFeed(clientId, after), { headers });
}

/**
 * A window reports the local session it shows (`target: null` for none) and
 * whether it has focus; agents default to the most recently focused window's.
 */
export async function PUT(req: Request) {
  const body = await req.json().catch(() => undefined);
  const clientId = typeof body?.clientId === 'string' ? body.clientId : '';
  if (!CLIENT_ID.test(clientId)) return NextResponse.json({ error: 'A clientId is required.', code: 'invalid' }, { status: 400 });
  const focused = body.focused === true;
  const target = body.target;
  if (target === null) {
    setSideChatClientTarget(clientId, null, focused);
    return NextResponse.json({ ok: true });
  }
  const provider = normalizeEngineKind(target?.provider);
  const valid = provider && SESSION_SIDE_CHAT[provider]
    && typeof target.slug === 'string' && SLUG.test(target.slug)
    && typeof target.sessionId === 'string' && SESSION_ID.test(target.sessionId)
    && (target.model === undefined || (typeof target.model === 'string' && MODEL.test(target.model)))
    && (target.effort === undefined || (typeof target.effort === 'string' && MODEL.test(target.effort)));
  if (!valid) return NextResponse.json({ error: 'A supported side chat target is required.', code: 'invalid' }, { status: 400 });
  setSideChatClientTarget(clientId, { provider, slug: target.slug, sessionId: target.sessionId, model: target.model, effort: target.effort }, focused);
  return NextResponse.json({ ok: true });
}

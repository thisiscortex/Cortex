import { NextResponse } from 'next/server';
import { sessionTitleStatus } from '@/lib/session-title-pending';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_IDS = 32;
const PROVIDER_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const SESSION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/** `GET ?provider=codex&id=<sessionId>&id=…` → `{ pending: [sessionId…], titles: { [sessionId]: title } }`. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const provider = params.get('provider') || '';
  const ids = params.getAll('id');
  if (!PROVIDER_PATTERN.test(provider) || ids.length > MAX_IDS || !ids.every((id) => SESSION_ID_PATTERN.test(id))) {
    return NextResponse.json({ error: 'Invalid provider or session ids' }, { status: 400 });
  }
  return NextResponse.json(sessionTitleStatus(provider, ids), { headers: { 'Cache-Control': 'no-store' } });
}

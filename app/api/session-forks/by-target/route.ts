import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { findSessionForkByTarget } from '@/lib/session-fork/target-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const provider = normalizeEngineKind(url.searchParams.get('provider'));
  const sessionId = url.searchParams.get('sessionId')?.trim() || '';
  if (!provider || !sessionId || sessionId.length > 512) {
    return NextResponse.json({ error: 'A provider and sessionId are required.' }, { status: 400 });
  }
  const forkId = findSessionForkByTarget({ provider, sessionId });
  if (!forkId) return NextResponse.json({ error: 'This session is not a fork child.', code: 'fork_not_found' }, { status: 404 });
  return NextResponse.json({ forkId }, { headers: { 'Cache-Control': 'no-store' } });
}

import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { discardPendingMerge, readPendingMergesForParent, readSessionMergeHistory } from '@/lib/session-fork/merge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parentFrom(request: Request) {
  const url = new URL(request.url);
  const provider = normalizeEngineKind(url.searchParams.get('provider'));
  const sessionId = url.searchParams.get('sessionId')?.trim() || '';
  if (!provider || !sessionId || sessionId.length > 512) return null;
  return { provider, sessionId, forkId: url.searchParams.get('forkId')?.trim() || '' };
}

export async function GET(request: Request) {
  const parent = parentFrom(request);
  if (!parent) return NextResponse.json({ error: 'A provider and sessionId are required.' }, { status: 400 });
  const merges = readPendingMergesForParent(parent).map((merge) => ({
    mergeId: merge.mergeId,
    forkId: merge.forkId,
    child: merge.child,
    turnCount: merge.turnCount,
    messages: merge.messages,
    createdAt: merge.createdAt,
  }));
  const history = readSessionMergeHistory(parent).map((entry) => ({
    mergeId: entry.mergeId,
    child: entry.child,
    messages: entry.messages,
    createdAt: entry.createdAt,
  }));
  return NextResponse.json({ merges, history }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(request: Request) {
  const parent = parentFrom(request);
  if (!parent || !parent.forkId) return NextResponse.json({ error: 'A provider, sessionId and forkId are required.' }, { status: 400 });
  discardPendingMerge(parent);
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}

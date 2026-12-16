import { NextResponse } from 'next/server';
import { readSessionForkContextPage } from '@/lib/session-fork/context';
import { withSessionForkDisplayMetadata } from '@/lib/session-fork/display-metadata';
import { SessionForkSnapshotError } from '@/lib/session-fork/snapshot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function numberParam(value: string | null, fallback: number): number | undefined {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export async function GET(request: Request, context: { params: Promise<{ forkId: string }> }) {
  const { forkId } = await context.params;
  const url = new URL(request.url);
  const directionValue = url.searchParams.get('direction') ?? 'forward';
  const direction = directionValue === 'forward' || directionValue === 'backward' ? directionValue : null;
  const cursorValue = url.searchParams.get('cursor');
  const cursor = cursorValue === null ? undefined : numberParam(cursorValue, 0);
  const limit = numberParam(url.searchParams.get('limit'), 20);
  if (!direction || cursorValue !== null && cursor === undefined || limit === undefined) {
    return NextResponse.json({ error: 'The fork history range is invalid.', code: 'fork_history_invalid' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const page = readSessionForkContextPage({ forkId, cursor, limit, direction });
    const messages = withSessionForkDisplayMetadata({ forkId, start: page.start, messages: page.messages });
    return NextResponse.json({ ...page, messages }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof SessionForkSnapshotError && error.code === 'snapshot_missing') {
      return NextResponse.json({ error: 'The fork draft was not found.', code: 'fork_not_found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ error: 'The fork history is unavailable.', code: 'fork_history_unavailable' }, { status: 422, headers: { 'Cache-Control': 'no-store' } });
  }
}

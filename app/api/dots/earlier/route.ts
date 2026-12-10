import { NextResponse } from 'next/server';
import { isDotsId } from '@/lib/dots/api';
import { readEarlierDotMessages } from '@/lib/dots/watcher';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One page of a dot's older messages, before the given message id. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const dotId = url.searchParams.get('dotId');
  const before = url.searchParams.get('before');
  if (!isDotsId(dotId) || !before || before.length > 400 || /[\u0000-\u001f\u007f]/.test(before)) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const messages = await readEarlierDotMessages(dotId, before);
    return NextResponse.json({ messages }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message.slice(0, 300) }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

import { NextResponse } from 'next/server';
import { isDotsId, isSendRequestId } from '@/lib/dots/api';
import { DOT_MESSAGE_MAX_LENGTH } from '@/lib/dots/types';
import { markDotViewing, readDotsSnapshot, sendDotMessage } from '@/lib/dots/watcher';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * The account's ChatGPT dots and the newest messages of each, served from the
 * in-process watcher cache. `?viewing=<dotId>` is the open panel's heartbeat:
 * it speeds up polling and keeps that dot's replies out of notifications.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const viewing = url.searchParams.get('viewing');
  if (viewing && isDotsId(viewing)) markDotViewing(viewing);
  const snapshot = await readDotsSnapshot({ waitForFirst: url.searchParams.get('wait') === '1' });
  return NextResponse.json(snapshot, { headers: NO_STORE });
}

/** Sends one message to a dot. `requestId` is a client UUID kept across retries. */
export async function POST(req: Request) {
  let body: { dotId?: unknown; text?: unknown; requestId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400, headers: NO_STORE });
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!isDotsId(body.dotId) || !isSendRequestId(body.requestId) || !text || text.length > DOT_MESSAGE_MAX_LENGTH) {
    return NextResponse.json({ error: 'Invalid message.' }, { status: 400, headers: NO_STORE });
  }
  try {
    const message = await sendDotMessage(body.dotId, text, body.requestId);
    return NextResponse.json({ message }, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message.slice(0, 300) }, { status: 502, headers: NO_STORE });
  }
}

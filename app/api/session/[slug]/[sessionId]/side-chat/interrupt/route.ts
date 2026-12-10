import { NextResponse } from 'next/server';
import { readSideChatBody, sideChatErrorResponse, sideChatIdFrom } from '@/lib/session-side-chat/http';
import { interruptSideChat } from '@/lib/session-side-chat/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Interrupt the side chat's current reply; the side chat stays open. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string; sessionId: string }> }) {
  try {
    const { sessionId } = await params;
    const { provider, body } = await readSideChatBody(req);
    await interruptSideChat({ provider, sessionId, sideChatId: sideChatIdFrom(body) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return sideChatErrorResponse(error, 'Could not interrupt the side chat.');
  }
}

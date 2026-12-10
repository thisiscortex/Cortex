import { NextResponse } from 'next/server';
import { readSideChatBody, sideChatErrorResponse, sideChatIdFrom } from '@/lib/session-side-chat/http';
import { startSideChat, stopSideChat, updateSideChatSettings } from '@/lib/session-side-chat/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string; sessionId: string }> };

/** Start (or restart) the session's read-only side chat → `{ sideChatId }`. */
export async function POST(req: Request, { params }: Params) {
  try {
    const { slug, sessionId } = await params;
    const { provider, body } = await readSideChatBody(req);
    const model = typeof body.model === 'string' ? body.model : undefined;
    const effort = typeof body.effort === 'string' ? body.effort : undefined;
    return NextResponse.json(await startSideChat({ provider, slug, sessionId, model, effort }));
  } catch (error) {
    return sideChatErrorResponse(error, 'Could not start the side chat.');
  }
}

/** Follow the parent's model/effort; applies from the next side chat message. */
export async function PATCH(req: Request, { params }: Params) {
  try {
    const { sessionId } = await params;
    const { provider, body } = await readSideChatBody(req);
    updateSideChatSettings({
      provider,
      sessionId,
      sideChatId: sideChatIdFrom(body),
      model: typeof body.model === 'string' ? body.model : undefined,
      effort: typeof body.effort === 'string' ? body.effort : undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return sideChatErrorResponse(error, 'Could not update the side chat.');
  }
}

/** Stop and dispose the side chat. Stopping one that already ended succeeds. */
export async function DELETE(req: Request, { params }: Params) {
  try {
    const { sessionId } = await params;
    const { provider, body } = await readSideChatBody(req);
    stopSideChat({ provider, sessionId, sideChatId: sideChatIdFrom(body) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return sideChatErrorResponse(error, 'Could not stop the side chat.');
  }
}

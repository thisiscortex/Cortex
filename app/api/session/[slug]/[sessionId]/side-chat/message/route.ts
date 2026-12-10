import { readSideChatBody, sideChatErrorResponse, sideChatIdFrom } from '@/lib/session-side-chat/http';
import { sendSideChatMessage, sideChatStatus, SessionSideChatError } from '@/lib/session-side-chat/service';
import type { SessionSideChatEvent } from '@/lib/session-side-chat/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One side chat turn as an NDJSON stream of SessionSideChatEvent. A client
 * disconnect only stops delivery; the turn keeps running (use /interrupt).
 */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string; sessionId: string }> }) {
  try {
    const { sessionId } = await params;
    const { provider, body } = await readSideChatBody(req);
    const target = { provider, sessionId, sideChatId: sideChatIdFrom(body) };
    const status = sideChatStatus(target);
    // Refuse before streaming so the client gets a normal JSON error.
    if (!status.running) throw new SessionSideChatError('not_running', 'This side chat has ended. Reopen the panel to start a new one.');
    if (status.busy) throw new SessionSideChatError('busy', 'Wait for the side chat to finish its reply.');
    const text = typeof body.text === 'string' ? body.text : '';

    const encoder = new TextEncoder();
    let open = true;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const emit = (event: SessionSideChatEvent) => {
          if (!open) return;
          try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); } catch { open = false; }
        };
        sendSideChatMessage({ ...target, text }, emit)
          .catch((error) => {
            const code = error instanceof SessionSideChatError ? error.code : 'failed';
            const message = error instanceof Error ? error.message : 'The side chat reply failed.';
            emit({ type: 'error', message, code });
            emit({ type: 'turn_end', error: message });
          })
          .finally(() => {
            if (!open) return;
            open = false;
            try { controller.close(); } catch { /* already closed */ }
          });
      },
      cancel() {
        open = false;
      },
    });
    return new Response(stream, {
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return sideChatErrorResponse(error, 'Could not send the side chat message.');
  }
}

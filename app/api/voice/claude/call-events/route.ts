import { watchClaudeBusinessCall } from '@/lib/local-concierge/claude-call';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Newline-delimited events of one Claude voice phone call. No spoken text. */
export async function GET(req: Request) {
  const handle = new URL(req.url).searchParams.get('handle') || '';
  const encoder = new TextEncoder();
  let detach: (() => void) | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        try { controller.close(); } catch { /* already closed */ }
      };
      detach = watchClaudeBusinessCall(handle, (event) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          if (event.type === 'closed') close();
        } catch { /* the renderer went away */ }
      });
      if (!detach) close();
      req.signal.addEventListener('abort', () => detach?.(), { once: true });
    },
    cancel() {
      detach?.();
    },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' },
  });
}

import { NextResponse } from 'next/server';
import { watchClaudeVoiceCall } from '@/lib/voice/claude-native/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const handle = new URL(req.url).searchParams.get('handle') || '';
  const encoder = new TextEncoder();
  let unwatch: (() => void) | null = null;
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const pending: Uint8Array[] = [];
  let ended = false;
  const close = () => {
    ended = true;
    unwatch?.();
    try { controller?.close(); } catch { /* already closed by the client */ }
  };
  unwatch = watchClaudeVoiceCall(handle, (event) => {
    const line = encoder.encode(`${JSON.stringify(event)}\n`);
    if (controller) controller.enqueue(line);
    else pending.push(line);
    if (event.type === 'closed') queueMicrotask(close);
  });
  if (!unwatch) return NextResponse.json({ error: 'Voice call not found' }, { status: 404 });
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
      for (const line of pending.splice(0)) value.enqueue(line);
      if (ended) close();
    },
    cancel: () => { ended = true; unwatch?.(); },
  });
  req.signal.addEventListener('abort', close, { once: true });
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

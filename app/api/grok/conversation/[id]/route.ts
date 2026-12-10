import { NextResponse } from 'next/server';
import { parseGrokConversation } from '@/lib/grok-web-history';
import { readWebConversationBridge } from '@/lib/web-conversation-bridge';
import { readWebConversationMessage, webConversationRouteError } from '@/lib/web-conversation-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const raw = await readWebConversationBridge('grok-web', 'read', { id });
    return NextResponse.json(parseGrokConversation(raw));
  } catch (error) {
    const failure = webConversationRouteError(error);
    return NextResponse.json(failure.payload, { status: failure.status });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const input = await readWebConversationMessage(req);
  if (!input.ok) return NextResponse.json(input.payload, { status: input.status });

  try {
    const raw = await readWebConversationBridge('grok-web', 'send', { id, message: input.message });
    const conversation = parseGrokConversation(raw);
    return new Response(`${JSON.stringify({ type: 'done', conversation })}\n`, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    });
  } catch (error) {
    const failure = webConversationRouteError(error);
    return NextResponse.json(failure.payload, { status: failure.status });
  }
}

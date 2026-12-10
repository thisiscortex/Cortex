import { NextResponse } from 'next/server';
import { parseGeminiConversationList } from '@/lib/gemini-web';
import { readWebConversationBridge } from '@/lib/web-conversation-bridge';
import {
  boundedHistoryLimit,
  decodeHistoryCursor,
  encodeHistoryCursor,
  webConversationRouteError,
} from '@/lib/web-conversation-route';
import type { WebConversationPage } from '@/lib/web-conversation-types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const limit = boundedHistoryLimit(url.searchParams.get('limit'));
  const offset = decodeHistoryCursor(url.searchParams.get('cursor'));
  try {
    // The current private list RPC has no stable continuation token. Fetch its
    // bounded 100-item window once, then expose a stable Cortex cursor over it.
    const raw = await readWebConversationBridge('gemini', 'list', { limit: 100 });
    const available = parseGeminiConversationList(raw).slice(0, 100);
    const items = available.slice(offset, offset + limit);
    const consumed = offset + items.length;
    const page: WebConversationPage = {
      items,
      total: available.length,
      limit,
      nextCursor: consumed < available.length ? encodeHistoryCursor(consumed) : null,
    };
    return NextResponse.json(page);
  } catch (error) {
    const failure = webConversationRouteError(error);
    return NextResponse.json(failure.payload, { status: failure.status });
  }
}

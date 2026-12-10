import { NextResponse } from 'next/server';
import { parseGrokConversationList } from '@/lib/grok-web-history';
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
    // Grok's current history endpoint exposes a bounded limit but no stable
    // continuation token, so Cortex paginates its 100-item provider window.
    const raw = await readWebConversationBridge('grok-web', 'list', { limit: 100 });
    const available = parseGrokConversationList(raw).slice(0, 100);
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

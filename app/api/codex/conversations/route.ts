import { NextResponse } from 'next/server';
import { codexGet, codexLatestAssistantText, codexSearchConversations, codexSend, type CodexAttachment } from '@/lib/codex-web';
import { codexCliLoginRequiredPayload, isCodexCliLoginRequiredError } from '@/lib/codex-cli-auth';
import type { CodexConversationSummary } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

// Start a new chatgpt.com conversation by sending the first message through the
// Android backend bridge. ChatGPT only assigns a conversation id once the first
// turn lands, so the bridge returns it with the assistant reply.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const message = (body.message as string | undefined)?.trim() ?? '';
  const attachments = Array.isArray(body.attachments) ? (body.attachments as CodexAttachment[]) : [];
  if (!message && !attachments.length) {
    return NextResponse.json({ error: 'Empty message' }, { status: 400 });
  }
  try {
    const { reply, conversationId } = await codexSend('', message, attachments);
    if (!conversationId) {
      return NextResponse.json(
        { error: 'Message sent but ChatGPT did not assign a conversation id' },
        { status: 502 },
      );
    }
    const resolvedReply = reply || (await codexLatestAssistantText(conversationId).catch(() => ''));
    return NextResponse.json({ id: conversationId, reply: resolvedReply });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// List the account's chatgpt.com web conversations (read-only). Mirrors the
// Claude conversations GET.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const query = (url.searchParams.get('query') || '').trim();
  const offset = boundedQueryInteger(url.searchParams.get('offset'), 0, Number.MAX_SAFE_INTEGER);
  const limit = boundedQueryInteger(url.searchParams.get('limit'), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, 1);
  try {
    if (query) {
      if (query.length > 200) return NextResponse.json({ error: 'Search query is too long' }, { status: 400 });
      const items = await codexSearchConversations(query, limit);
      return NextResponse.json({ items, total: items.length, offset: 0, limit, nextOffset: null, search: true });
    }
    const data = await codexGet(
      `/backend-api/conversations?offset=${offset}&limit=${limit}&order=updated`,
    );
    const list = Array.isArray(data?.items) ? data.items : [];
    const summaries: CodexConversationSummary[] = list
      .filter((c: any) => c?.id)
      .map((c: any) => ({
        id: c.id,
        name: c.title || 'Untitled',
        updatedAt: c.update_time,
        createdAt: c.create_time,
      }));
    const responseOffset = Number.isSafeInteger(data?.offset) && data.offset >= 0 ? data.offset : offset;
    const responseLimit = Number.isSafeInteger(data?.limit) && data.limit > 0 ? data.limit : limit;
    const total = Number.isSafeInteger(data?.total) && data.total >= 0
      ? data.total
      : responseOffset + summaries.length;
    const consumed = responseOffset + summaries.length;
    const hasMore = summaries.length > 0 && (summaries.length >= responseLimit || consumed < total);
    const nextOffset = hasMore ? consumed : null;
    return NextResponse.json({
      items: summaries,
      total,
      offset: responseOffset,
      limit: responseLimit,
      nextOffset,
    });
  } catch (e: any) {
    if (isCodexCliLoginRequiredError(e)) {
      return NextResponse.json(codexCliLoginRequiredPayload(), { status: 401 });
    }
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

function boundedQueryInteger(
  value: string | null,
  fallback: number,
  maximum: number,
  minimum = 0,
): number {
  if (value === null || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

import { NextResponse } from 'next/server';
import { pageSubagentConversation, readSubagentConversation } from '@/lib/subagents';
import { isSubagentProvider } from '@/lib/subagent-support';
import { chatLockForTarget, readChatLockConversation } from '@/lib/chat-lock/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

export async function GET(req: Request, { params }: { params: Promise<{ slug: string; sessionId: string; agentId: string }> }) {
  const { slug, sessionId, agentId } = await params;
  const url = new URL(req.url);
  const provider = url.searchParams.get('provider');
  if (!isSubagentProvider(provider)) return NextResponse.json({ error: 'Unsupported provider.' }, { status: 400, headers });
  const beforeText = url.searchParams.get('before');
  if (beforeText !== null && !/^\d+$/.test(beforeText)) return NextResponse.json({ error: 'Invalid page offset.' }, { status: 400, headers });
  const query = url.searchParams.get('q')?.trim().toLowerCase() || '';
  if (query.length > 120) return NextResponse.json({ error: 'Search query is too long.' }, { status: 400, headers });
  try {
    if (chatLockForTarget({ provider, slug, sessionId })) {
      readChatLockConversation({ provider, slug, sessionId });
    }
    const started = performance.now();
    const conversation = await readSubagentConversation(provider, slug, sessionId, agentId, url.searchParams.get('inherited') === '1');
    const readAt = performance.now();
    const page = pageSubagentConversation(conversation, beforeText === null ? null : Number(beforeText), query);
    const pagedAt = performance.now();
    return NextResponse.json(page, {
      headers: {
        ...headers,
        'Server-Timing': `read;dur=${(readAt - started).toFixed(2)}, page;dur=${(pagedAt - readAt).toFixed(2)}`,
      },
    });
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 500;
    return NextResponse.json({ error: status === 404 ? 'Sub-agent not found.' : 'Could not read the sub-agent conversation.' }, { status, headers });
  }
}

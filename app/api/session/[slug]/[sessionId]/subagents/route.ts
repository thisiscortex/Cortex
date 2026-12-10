import { NextResponse } from 'next/server';
import { listSubagents } from '@/lib/subagents';
import { isSubagentProvider } from '@/lib/subagent-support';
import { chatLockForTarget, readChatLockConversation } from '@/lib/chat-lock/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

export async function GET(req: Request, { params }: { params: Promise<{ slug: string; sessionId: string }> }) {
  const { slug, sessionId } = await params;
  const provider = new URL(req.url).searchParams.get('provider');
  if (!isSubagentProvider(provider)) return NextResponse.json({ error: 'Unsupported provider.' }, { status: 400, headers });
  try {
    if (chatLockForTarget({ provider, slug, sessionId })) {
      readChatLockConversation({ provider, slug, sessionId });
    }
    const started = performance.now();
    const subagents = listSubagents(provider, slug, sessionId);
    return NextResponse.json({ subagents }, {
      headers: { ...headers, 'Server-Timing': `registry;dur=${(performance.now() - started).toFixed(2)}` },
    });
  }
  catch (error) { return NextResponse.json({ error: 'Session not found.' }, { status: error && typeof error === 'object' && 'status' in error ? Number(error.status) : 500, headers }); }
}

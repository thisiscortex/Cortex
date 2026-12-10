import { NextResponse } from 'next/server';
import { searchConversations } from '@/lib/knowledge-graph';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Search only conversation documents from the Knowledge Graph vault. */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams.get('q') || '';
    return NextResponse.json(searchConversations(q));
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Conversation search failed' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { syncConversationWithLlm } from '@/lib/knowledge-graph';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Manual "Sync via LLM" button target: re-extracts one conversation via the
// CLI matching its own provider (Claude, or Codex for Codex/Local sessions)
// and upserts it into the vault. See lib/knowledge-graph/index.ts's
// syncConversationWithLlm for the ledger-diff mechanics that keep repeat
// syncs of the same conversation from inflating mention counts.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const providerKind = normalizeEngineKind(body?.providerKind);
  const slug = typeof body?.slug === 'string' ? body.slug : '';
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
  if (!providerKind || !slug || !sessionId) {
    return NextResponse.json({ error: 'providerKind, slug and sessionId are required' }, { status: 400 });
  }
  try {
    const result = await syncConversationWithLlm({ providerKind, slug, sessionId, label: slug, mtime: Date.now() });
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Sync failed' }, { status: e?.status || 500 });
  }
}

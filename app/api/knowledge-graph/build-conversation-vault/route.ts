import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { buildConversationVault } from '@/lib/knowledge-graph';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Per-conversation "Build graph" button target: writes a standalone Obsidian
// vault for one conversation — separate from the shared Knowledge Graph vault.
//
// Cached by default: an unchanged transcript returns the stored graph without
// re-running extraction (the response's `cached` flag says which happened).
//   `allowStale: true` — answer from the cache even when the transcript moved
//     on, refreshing behind the response (`stale: true`). This is what opening
//     the graph uses, so the popup never blocks on an extraction.
//   `force: true` — ignore the cache and re-extract.
// Which extractor runs — the local parser or the provider LLM — comes from
// settings. See lib/knowledge-graph/conversation-graph.ts.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const providerKind = normalizeEngineKind(body?.providerKind);
  const slug = typeof body?.slug === 'string' ? body.slug : '';
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
  const force = body?.force === true;
  const allowStale = body?.allowStale === true;
  if (!providerKind || !slug || !sessionId) {
    return NextResponse.json({ error: 'providerKind, slug and sessionId are required' }, { status: 400 });
  }
  try {
    const result = await buildConversationVault({ providerKind, slug, sessionId, label: slug, mtime: Date.now(), force, allowStale });
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Build failed' }, { status: e?.status || 500 });
  }
}

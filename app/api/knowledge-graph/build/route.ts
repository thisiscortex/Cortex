import { NextResponse } from 'next/server';
import { rebuildGraph } from '@/lib/knowledge-graph';
import { isGraphLocked } from '@/lib/knowledge-graph/lock';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Rebuilding walks every project's sessions and git history and rewrites the
// vault, so a full rebuild must fail fast (rather than queue) against another
// write already in progress — including the auto per-turn/LLM-sync
// incremental paths, which now share the same lock (lib/knowledge-graph/lock.ts).
export async function POST(req: Request) {
  if (isGraphLocked()) {
    return NextResponse.json({ error: 'A graph write is already in progress' }, { status: 409 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    const useLlm = body?.useLlm === true;
    const status = await rebuildGraph({ useLlm });
    return NextResponse.json(status);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Rebuild failed' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { getGraphView } from '@/lib/knowledge-graph';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A bounded node/edge list for the in-app D3 force-directed graph view.
// `focus=<entityId>` returns just that entity's ego network; otherwise the
// top-mentioned entities overall, capped by `limit`.
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const focus = url.searchParams.get('focus') || undefined;
    const limitParam = url.searchParams.get('limit');
    const limit = limitParam ? Number(limitParam) : undefined;
    return NextResponse.json(getGraphView({ focus, limit }));
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not load graph view' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { search } from '@/lib/knowledge-graph';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Resolve a query to its best-matching entity + aggregated context. */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams.get('q') || '';
    return NextResponse.json(search(q));
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Search failed' }, { status: 500 });
  }
}

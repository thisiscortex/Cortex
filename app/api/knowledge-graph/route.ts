import { NextResponse } from 'next/server';
import { getGraphStatus } from '@/lib/knowledge-graph';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Current graph status (stats + vault path) parsed from the Obsidian vault. */
export async function GET() {
  try {
    return NextResponse.json(getGraphStatus());
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not read knowledge graph' }, { status: 500 });
  }
}

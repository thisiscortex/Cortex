import { NextResponse } from 'next/server';
import { listDirectory } from '@/lib/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The installable MCP server catalog (Anthropic directory) for the `/mcp`
// browser. Cached server-side; degrades to a 502 if the upstream is unreachable.
export async function GET() {
  try {
    return NextResponse.json({ servers: await listDirectory() });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not load directory' }, { status: 502 });
  }
}

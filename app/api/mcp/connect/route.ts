import { NextResponse } from 'next/server';
import { connectDirectoryServer, listMcpServers } from '@/lib/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Installs a directory server (by its directory id). auth_required servers also
// kick off an OAuth flow in the browser — the response says 'auth_started' and
// the client refreshes once the user finishes signing in. Claude-only.
export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!id) {
    return NextResponse.json({ error: 'A directory server id is required' }, { status: 400 });
  }
  try {
    const result = await connectDirectoryServer(id);
    return NextResponse.json({ ...result, servers: await listMcpServers('claude') });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Could not connect server' }, { status: 400 });
  }
}

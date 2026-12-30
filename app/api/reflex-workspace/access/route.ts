import { NextResponse } from 'next/server';
import { readReflexAccess, writeReflexAccess } from '@/lib/reflex-workspace/access';
import { readReflexWorkspaces } from '@/lib/reflex-workspace/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = () => NextResponse.json({
  ...readReflexAccess(),
  workspaces: readReflexWorkspaces().map(({ id, name }) => ({ id, name })),
}, { headers: { 'Cache-Control': 'no-store' } });

/** Changing who is trusted takes a request from Cortex's own page. */
function fromThisApp(req: Request): boolean {
  try { return new URL(req.headers.get('origin') ?? '').host === req.headers.get('host'); } catch { return false; }
}

export async function GET() {
  return reply();
}

export async function PUT(req: Request) {
  if (!fromThisApp(req)) return NextResponse.json({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  try {
    writeReflexAccess({ trustedNumbers: body?.trustedNumbers, publicWorkspaces: body?.publicWorkspaces });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save.' }, { status: 400 });
  }
  return reply();
}

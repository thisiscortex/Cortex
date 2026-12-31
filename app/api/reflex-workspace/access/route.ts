import { NextResponse } from 'next/server';
import { readReflexAccess, writeReflexAccess } from '@/lib/reflex-workspace/access';
import { readPublicDefinition } from '@/lib/reflex-workspace/public-turn';
import { readReflexWorkspaces } from '@/lib/reflex-workspace/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = () => NextResponse.json({
  ...readReflexAccess(),
  workspaces: readReflexWorkspaces().map(({ id, name, cwd }) => ({ id, name, hasPublicFile: !!readPublicDefinition(cwd) })),
}, { headers: { 'Cache-Control': 'no-store' } });

/** Refuses another host name that merely resolves to this computer. */
function loopbackHost(req: Request): boolean {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.get('host') ?? '');
}

/** Changing who is trusted takes a request from Cortex's own page. */
function fromThisApp(req: Request): boolean {
  try { return new URL(req.headers.get('origin') ?? '').host === req.headers.get('host'); } catch { return false; }
}

export async function GET(req: Request) {
  if (!loopbackHost(req)) return NextResponse.json({ error: 'Not allowed.' }, { status: 403 });
  return reply();
}

export async function PUT(req: Request) {
  if (!loopbackHost(req) || !fromThisApp(req)) return NextResponse.json({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  try {
    writeReflexAccess({ trustedNumbers: body?.trustedNumbers, publicWorkspaces: body?.publicWorkspaces, sources: readReflexAccess().sources });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save.' }, { status: 400 });
  }
  return reply();
}

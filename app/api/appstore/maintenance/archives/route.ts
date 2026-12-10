import { NextResponse } from 'next/server';
import { sweepArchives } from '@/lib/appstore/archive-sweeper';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

/**
 * Remove completed download archives that no install needs any more.
 *
 * A dry run is the DEFAULT: the body must say `{"dryRun": false}` to delete.
 * The result lists every file with its size so a caller can show what a sweep
 * freed (or would free) before it happens.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Cross-origin requests are not accepted.' }, { status: 403 });
  let body: { dryRun?: unknown } = {};
  try { body = (await req.json()) as typeof body; } catch { /* empty body means dry run */ }
  const result = sweepArchives({ dryRun: body.dryRun !== false });
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}

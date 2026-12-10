import { NextResponse } from 'next/server';
import { runSharedLibsMaintenance } from '@/lib/shared-libs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}

/**
 * Share byte-identical native libraries (torch, numpy, scipy, ...) across Cortex's
 * Python venvs as hardlinks to one store (`<data>/shared-libs/store`).
 *
 * A dry run is the DEFAULT: the body must say `{"dryRun": false}` to change
 * anything. Only one apply runs at a time; a second caller gets
 * `status: "already-running"`. The result lists each group with the bytes it frees.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: 'Cross-origin requests are not accepted.' }, { status: 403 });
  let body: { dryRun?: unknown } = {};
  try { body = (await req.json()) as typeof body; } catch { /* empty body means dry run */ }
  const result = await runSharedLibsMaintenance({ dryRun: body.dryRun !== false });
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}

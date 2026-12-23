import { NextResponse } from 'next/server';

import { readDiveSteps } from '@/lib/dive-steps';
import { COMPUTER_CONTROL_LOG_DIR } from '@/lib/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST so the task prompt never lands in a URL or access log.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { call?: unknown; since?: unknown } | null;
  const call = typeof body?.call === 'string' ? body.call.slice(0, 40_000) : '';
  return NextResponse.json({ steps: readDiveSteps(COMPUTER_CONTROL_LOG_DIR, call, Number(body?.since) || 0) });
}

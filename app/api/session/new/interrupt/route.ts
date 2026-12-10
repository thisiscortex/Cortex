import { NextResponse } from 'next/server';
import { triggerInterrupt } from '@/lib/interrupt-registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Stops a brand-new session's first turn while it is still streaming (before a
// real session id exists). The turn id — published by /api/session/new as
// `{ type: 'turn', turnId }` — is the interrupt key. `ok: false` is a harmless
// no-op (the turn already finished or the id is unknown).
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const turnId = typeof body.turnId === 'string' ? body.turnId : '';
  if (!turnId) {
    return NextResponse.json({ error: 'A turnId is required' }, { status: 400 });
  }
  const ok = triggerInterrupt(turnId);
  return NextResponse.json({ ok });
}

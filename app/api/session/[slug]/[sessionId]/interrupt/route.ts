import { NextResponse } from 'next/server';
import { triggerInterrupt } from '@/lib/interrupt-registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Stops an in-flight turn: fires its interrupt signal so the engine kills the
// running CLI subprocess (and any /goal loop halts). The turn id is the one the
// streaming POST published as `{ type: 'turn', turnId }`. `ok: false` means the
// turn already finished or the id is unknown — a harmless no-op.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const turnId = typeof body.turnId === 'string' ? body.turnId : '';
  if (!turnId) {
    return NextResponse.json({ error: 'A turnId is required' }, { status: 400 });
  }
  const ok = triggerInterrupt(turnId);
  return NextResponse.json({ ok });
}

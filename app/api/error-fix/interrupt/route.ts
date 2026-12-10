import { NextResponse } from 'next/server';
import { triggerInterrupt } from '@/lib/interrupt-registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const turnId = typeof body.turnId === 'string' ? body.turnId : '';
  if (!turnId) {
    return NextResponse.json({ error: 'A turnId is required' }, { status: 400 });
  }
  return NextResponse.json({ ok: triggerInterrupt(turnId) });
}

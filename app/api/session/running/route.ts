import { NextResponse } from 'next/server';
import { activeRunningTurnSnapshot } from '@/lib/turn-control-registry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { running: activeRunningTurnSnapshot() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

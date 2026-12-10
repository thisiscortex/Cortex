import { NextResponse } from 'next/server';
import { listChatLockStatus } from '@/lib/chat-lock/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ locks: listChatLockStatus().map(({ unlockedTargets: _privateTargets, ...lock }) => lock) }, { headers: { 'Cache-Control': 'no-store' } });
}

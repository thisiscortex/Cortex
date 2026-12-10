import { NextResponse } from 'next/server';
import { signOutSweetWalletDashboard } from '@/lib/sweet-wallet-dashboard/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  return NextResponse.json({ config: signOutSweetWalletDashboard() }, {
    headers: { 'cache-control': 'no-store' },
  });
}

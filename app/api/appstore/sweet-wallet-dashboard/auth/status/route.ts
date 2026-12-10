import { NextRequest, NextResponse } from 'next/server';
import { sweetWalletDashboardAuthStatus } from '@/lib/sweet-wallet-dashboard/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json(sweetWalletDashboardAuthStatus(
      request.nextUrl.origin,
      request.nextUrl.searchParams.get('app'),
    ), {
      headers: { 'cache-control': 'no-store' },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not inspect Sweet sign-in.' }, {
      status: 400,
      headers: { 'cache-control': 'no-store' },
    });
  }
}

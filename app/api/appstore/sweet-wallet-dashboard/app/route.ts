import { NextRequest, NextResponse } from 'next/server';
import { sweetWalletDashboardAuthStatus } from '@/lib/sweet-wallet-dashboard/auth';
import { switchSweetDashboardApp, SweetDashboardError } from '@/lib/sweet-wallet-dashboard/client';
import { redactSweetWalletDashboardConfig, SELECTABLE_SWEET_WALLET_APPS } from '@/lib/sweet-wallet-dashboard/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { app?: unknown };
    if (!SELECTABLE_SWEET_WALLET_APPS.includes(body?.app as typeof SELECTABLE_SWEET_WALLET_APPS[number])) {
      return NextResponse.json({ error: 'Choose a supported Web3Intelligence Earning Dashboard app.' }, { status: 400, headers: { 'cache-control': 'no-store' } });
    }
    const config = await switchSweetDashboardApp(body?.app);
    return NextResponse.json({
      app: config.app,
      auth: sweetWalletDashboardAuthStatus(request.nextUrl.origin, config.app),
      config: redactSweetWalletDashboardConfig(),
    }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Could not switch the Sweet Wallet app.',
    }, {
      status: error instanceof SweetDashboardError ? error.status : 400,
      headers: { 'cache-control': 'no-store' },
    });
  }
}

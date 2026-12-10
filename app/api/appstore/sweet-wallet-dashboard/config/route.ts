import { NextRequest, NextResponse } from 'next/server';
import {
  loadSweetWalletDashboardRpcConfig,
  redactSweetWalletDashboardConfig,
  resetSweetWalletDashboardRpcConfig,
  saveSweetWalletDashboardRpcConfig,
} from '@/lib/sweet-wallet-dashboard/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function errorResponse(error: unknown) {
  return NextResponse.json(
    { error: error instanceof Error ? error.message : 'Could not update Web3Intelligence Earning Dashboard configuration.' },
    { status: 400 },
  );
}

export async function GET() {
  return NextResponse.json(redactSweetWalletDashboardConfig(), {
    headers: { 'cache-control': 'no-store' },
  });
}

export async function PUT(request: NextRequest) {
  const previous = loadSweetWalletDashboardRpcConfig();
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Configuration must be an object.');
    saveSweetWalletDashboardRpcConfig(body as Record<string, unknown>);
    return NextResponse.json({ config: redactSweetWalletDashboardConfig() }, {
      headers: { 'cache-control': 'no-store' },
    });
  } catch (error) {
    if (previous) saveSweetWalletDashboardRpcConfig({
      solanaRpcUrl: previous.solanaRpcUrl,
      evmRpcUrls: previous.evmRpcUrls,
    });
    else resetSweetWalletDashboardRpcConfig();
    return errorResponse(error);
  }
}

export async function DELETE() {
  resetSweetWalletDashboardRpcConfig();
  return NextResponse.json({ config: redactSweetWalletDashboardConfig() }, {
    headers: { 'cache-control': 'no-store' },
  });
}

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  fetchSweetProfitWallets,
  SweetDashboardError,
  updateSweetProfitWallets,
} from '@/lib/sweet-wallet-dashboard/client';
import { sweetWalletDashboardRendererToken } from '@/lib/sweet-wallet-dashboard/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RENDERER_COOKIE = 'cortex_sweet_dashboard_renderer';
const PROFIT_WALLET_FIELDS = new Set(['evmAddress', 'solAddress', 'suiAddress']);

function authorized(request: NextRequest): boolean {
  const actual = request.cookies.get(RENDERER_COOKIE)?.value || '';
  const expected = sweetWalletDashboardRendererToken();
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function errorResponse(error: unknown): NextResponse {
  return NextResponse.json({
    ok: false,
    code: error instanceof SweetDashboardError ? error.code : 'SWEET_PROFIT_WALLETS_ERROR',
    error: error instanceof Error ? error.message : 'Could not update Sweet profit wallets.',
  }, {
    status: error instanceof SweetDashboardError ? error.status : 400,
    headers: { 'cache-control': 'no-store' },
  });
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Forbidden.' }, { status: 403 });
  try {
    return NextResponse.json({ ok: true, ...(await fetchSweetProfitWallets()) }, {
      headers: { 'cache-control': 'no-store' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  // Authenticate before parsing so MCP children and unrelated local processes
  // cannot use this route to mutate the active Sweet app's fee destinations.
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Forbidden.' }, { status: 403 });
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('Profit wallet settings must be an object.');
    }
    const input = body as Record<string, unknown>;
    const unsupported = Object.keys(input).find((key) => !PROFIT_WALLET_FIELDS.has(key));
    if (unsupported) throw new Error(`Profit wallet field is not supported: ${unsupported}`);
    return NextResponse.json({ ok: true, ...(await updateSweetProfitWallets(input)) }, {
      headers: { 'cache-control': 'no-store' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSweetDashboardView, SweetDashboardError, type DashboardView } from '@/lib/sweet-wallet-dashboard/client';
import { sweetWalletDashboardMcpToken } from '@/lib/sweet-wallet-dashboard/config';
import { openSweetWalletDashboardWindow } from '@/lib/sweet-wallet-dashboard/electron-bridge';
import { startSweetSignInFromMcp } from '@/lib/sweet-wallet-dashboard/mcp-sign-in';
import { sweetAdsMcpController } from '@/lib/sweet-wallet-dashboard/mcp-ads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const READ_TOOLS: Record<string, DashboardView> = {
  sweet_dashboard_status: 'status',
  sweet_dashboard_summary: 'summary',
  sweet_dashboard_provider_fees: 'providers',
  sweet_dashboard_leverage_referral: 'leverage',
  sweet_dashboard_fee_allocations: 'allocations',
  sweet_dashboard_swap_transactions: 'transactions',
  sweet_dashboard_referral_link: 'referral',
};
const ADS_TOOLS = new Set([
  'sweet_dashboard_list_ads',
  'sweet_dashboard_add_ad',
  'sweet_dashboard_edit_ad',
]);
const OPEN_TOOL = 'sweet_dashboard_open';
const SIGN_IN_TOOL = 'sweet_dashboard_sign_in';
const BODY_FIELDS = new Set(['tool', 'arguments']);

function authorized(request: NextRequest): boolean {
  const actual = request.headers.get('x-cortex-sweet-dashboard-token') || '';
  const expected = sweetWalletDashboardMcpToken();
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

export async function POST(request: NextRequest) {
  // Authenticate before body parsing so an untrusted local process cannot use
  // this route as a JSON parser or probe configured financial data.
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Forbidden.' }, { status: 403 });
  try {
    const body = await request.json() as { tool?: unknown; arguments?: unknown };
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ ok: false, error: 'MCP request must be an object.' }, { status: 400 });
    }
    const unsupported = Object.keys(body).find((key) => !BODY_FIELDS.has(key));
    if (unsupported) {
      return NextResponse.json({ ok: false, error: `MCP request field is not supported: ${unsupported}` }, { status: 400 });
    }
    const tool = typeof body.tool === 'string' ? body.tool : '';
    const view = READ_TOOLS[tool];
    if (!view && !ADS_TOOLS.has(tool) && tool !== OPEN_TOOL && tool !== SIGN_IN_TOOL) {
      return NextResponse.json({ ok: false, error: 'Unsupported Sweet dashboard tool.' }, { status: 400 });
    }
    const args = body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
      ? body.arguments as Record<string, unknown>
      : {};
    const result = tool === OPEN_TOOL
      ? await openSweetWalletDashboardWindow()
      : tool === SIGN_IN_TOOL
      ? await startSweetSignInFromMcp(args, request.nextUrl.origin)
      : view
      ? await getSweetDashboardView(view, args)
      : tool === 'sweet_dashboard_list_ads'
        ? await sweetAdsMcpController.list(args)
        : tool === 'sweet_dashboard_add_ad'
          ? await sweetAdsMcpController.add(args)
          : await sweetAdsMcpController.edit(args);
    return NextResponse.json({ ok: true, result }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    const status = error instanceof SweetDashboardError ? error.status : 400;
    return NextResponse.json({
      ok: false,
      code: error instanceof SweetDashboardError ? error.code : 'SWEET_DASHBOARD_MCP_ERROR',
      error: error instanceof Error ? error.message : 'Sweet dashboard tool failed.',
    }, { status, headers: { 'cache-control': 'no-store' } });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import {
  getSweetDashboardView,
  SweetDashboardError,
  type DashboardView,
} from '@/lib/sweet-wallet-dashboard/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VIEWS = new Set<DashboardView>(['status', 'summary', 'providers', 'leverage', 'allocations', 'transactions']);

export async function GET(request: NextRequest) {
  const view = request.nextUrl.searchParams.get('view') as DashboardView | null;
  if (!view || !VIEWS.has(view)) {
    return NextResponse.json({ error: 'Choose an exact supported dashboard view.' }, { status: 400 });
  }
  try {
    const result = await getSweetDashboardView(view, {
      period: request.nextUrl.searchParams.get('period'),
      scope: request.nextUrl.searchParams.get('scope'),
      network: request.nextUrl.searchParams.get('network'),
      skip: request.nextUrl.searchParams.get('skip'),
      take: request.nextUrl.searchParams.get('take'),
    });
    return NextResponse.json({ ok: true, result }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    const status = error instanceof SweetDashboardError ? error.status : 500;
    return NextResponse.json({
      ok: false,
      code: error instanceof SweetDashboardError ? error.code : 'SWEET_DASHBOARD_ERROR',
      error: error instanceof Error ? error.message : 'Could not load Web3Intelligence Earning Dashboard.',
    }, { status, headers: { 'cache-control': 'no-store' } });
  }
}

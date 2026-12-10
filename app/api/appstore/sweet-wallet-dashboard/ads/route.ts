import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  fetchSweetAdsSettings,
  SweetDashboardError,
  type SweetAdKind,
  updateSweetAdsSettings,
} from '@/lib/sweet-wallet-dashboard/client';
import { sweetWalletDashboardRendererToken } from '@/lib/sweet-wallet-dashboard/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RENDERER_COOKIE = 'cortex_sweet_dashboard_renderer';
const BODY_FIELDS = new Set(['kind', 'ads']);

function authorized(request: NextRequest): boolean {
  const actual = request.cookies.get(RENDERER_COOKIE)?.value || '';
  const expected = sweetWalletDashboardRendererToken();
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function errorResponse(error: unknown): NextResponse {
  return NextResponse.json({
    ok: false,
    code: error instanceof SweetDashboardError ? error.code : 'SWEET_ADS_ERROR',
    error: error instanceof Error ? error.message : 'Could not update Sweet advertising settings.',
  }, {
    status: error instanceof SweetDashboardError ? error.status : 400,
    headers: { 'cache-control': 'no-store' },
  });
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Forbidden.' }, { status: 403 });
  try {
    return NextResponse.json({ ok: true, ...(await fetchSweetAdsSettings()) }, {
      headers: { 'cache-control': 'no-store' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  // Authenticate before parsing so only the dedicated product window can
  // mutate the active Sweet app's advertising settings.
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Forbidden.' }, { status: 403 });
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('Advertising settings must be an object.');
    }
    const input = body as Record<string, unknown>;
    const unsupported = Object.keys(input).find((key) => !BODY_FIELDS.has(key));
    if (unsupported) throw new Error(`Advertising settings field is not supported: ${unsupported}`);
    const kind = input.kind;
    if (kind !== 'wallet' && kind !== 'explorer') throw new Error('Advertising settings kind is invalid.');
    return NextResponse.json({
      ok: true,
      ...(await updateSweetAdsSettings(kind as SweetAdKind, input.ads)),
    }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}

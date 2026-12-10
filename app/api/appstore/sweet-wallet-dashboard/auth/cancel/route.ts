import { NextRequest, NextResponse } from 'next/server';
import { cancelSweetWalletSignIn, sweetWalletDashboardAuthStatus } from '@/lib/sweet-wallet-dashboard/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const headers = { 'cache-control': 'no-store' };
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== request.nextUrl.origin || (site && site !== 'same-origin' && site !== 'none')) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403, headers });
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'Expected JSON.' }, { status: 415, headers });
  }
  try {
    if (Number(request.headers.get('content-length') || 0) > 512) throw new Error('Invalid cancellation.');
    const text = await request.text();
    if (text.length > 512) throw new Error('Invalid cancellation.');
    const body = JSON.parse(text);
    if (!body || Array.isArray(body) || Object.keys(body).length !== 1 || typeof body.attemptId !== 'string'
      || !/^[A-Za-z0-9_-]{43}$/.test(body.attemptId)) throw new Error('Invalid cancellation.');
    const cancelled = cancelSweetWalletSignIn(body.attemptId);
    return NextResponse.json({ cancelled, auth: sweetWalletDashboardAuthStatus(request.nextUrl.origin) }, { headers });
  } catch {
    return NextResponse.json({ error: 'Could not cancel this sign-in attempt.' }, { status: 400, headers });
  }
}

import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS = new Set(['shown', 'copied']);

// A side-effect-free beacon. The sandboxed Web3Intelligence Earning Dashboard window has no
// preload, so Electron main observes this request's success on the dashboard
// session to count referral_link_generated. Nothing is stored or forwarded,
// and the referral code is never sent here.
export async function POST(request: NextRequest) {
  const action = request.nextUrl.searchParams.get('action') || '';
  if (!ACTIONS.has(action)) return NextResponse.json({ ok: false, error: 'Unknown invite action.' }, { status: 400 });
  return new NextResponse(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

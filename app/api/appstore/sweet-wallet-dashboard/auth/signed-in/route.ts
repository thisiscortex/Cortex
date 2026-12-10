import { NextResponse } from 'next/server';
import { loadSweetWalletDashboardSession } from '@/lib/sweet-wallet-dashboard/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A side-effect-free sign-in probe for onboarding. Unlike auth/status it never
// issues a launch ticket, so polling it cannot churn sign-in state.
export async function GET() {
  let signedIn = false;
  try {
    signedIn = !!loadSweetWalletDashboardSession()?.accessToken;
  } catch { /* unreadable state reads as signed out */ }
  return NextResponse.json({ signedIn }, { headers: { 'cache-control': 'no-store' } });
}

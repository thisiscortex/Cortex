import { NextResponse } from 'next/server';
import { skyreversePlanAccess } from '@/lib/skydive-reverse-entitlement';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Asked before a Skyreverse pick, so an ineligible plan is named instead of chosen. */
export async function GET() {
  return NextResponse.json(skyreversePlanAccess(), { headers: { 'Cache-Control': 'no-store' } });
}

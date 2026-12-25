import { NextResponse } from 'next/server';
import { clearSkyreverseUnavailable, skyreversePlanAccess } from '@/lib/skydive-reverse-entitlement';
import { availableBackend } from '@/lib/skyreverse-runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Asked before a Skyreverse pick, so an ineligible plan is named instead of chosen. */
export async function GET() {
  return NextResponse.json(skyreversePlanAccess(), { headers: { 'Cache-Control': 'no-store' } });
}

/** A spoken switch to Jarvis Turbo: the same retry-and-check as picking Skyreverse, for a chat not saved yet. */
export async function POST() {
  const access = skyreversePlanAccess();
  if (access.eligible === true) clearSkyreverseUnavailable();
  return NextResponse.json(
    { ...access, eligible: access.eligible === true && availableBackend('skydive-reverse') !== 'cua' },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

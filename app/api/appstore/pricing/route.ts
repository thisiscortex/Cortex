import { NextResponse } from 'next/server';
import { getPassPricing } from '@/lib/appstore-subscription';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** What this product's two passes cost, or `null` when the service can't say (the UI then shows its fallback). */
export async function GET() {
  return NextResponse.json({ pricing: await getPassPricing() }, {
    headers: { 'Cache-Control': 'private, max-age=60' },
  });
}

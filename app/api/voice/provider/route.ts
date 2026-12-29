import { NextResponse } from 'next/server';
import { loadSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Cheap enough to poll during a call, unlike the full settings read. */
export async function GET() {
  return NextResponse.json({ voiceProvider: loadSettings().voiceProvider }, { headers: { 'Cache-Control': 'no-store' } });
}

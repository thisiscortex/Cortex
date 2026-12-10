import { NextResponse } from 'next/server';
import { voiceConversionService } from '@/lib/voice/voice-conversion-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const status = await voiceConversionService().warm();
  return NextResponse.json(status, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

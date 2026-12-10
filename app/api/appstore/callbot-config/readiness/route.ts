import { NextResponse } from 'next/server';
import { checkCallbotReadiness } from '@/lib/callbot-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(checkCallbotReadiness());
}

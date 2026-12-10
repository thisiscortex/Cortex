import { NextResponse } from 'next/server';
import { kimiAuthStatus } from '@/lib/kimi-cli-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const status = await kimiAuthStatus();
  return NextResponse.json(status, { status: status.error && !status.purchaseRequired ? 500 : 200 });
}

import { NextResponse } from 'next/server';
import { agyAuthStatus } from '@/lib/antigravity-cli-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const status = await agyAuthStatus();
  return NextResponse.json(status, { status: status.error ? 500 : 200 });
}

import { NextResponse } from 'next/server';
import { grokAuthStatus } from '@/lib/grok-cli-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const status = await grokAuthStatus();
  return NextResponse.json(status, { status: status.error ? 500 : 200 });
}

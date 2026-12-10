import { NextResponse } from 'next/server';
import { codexCliAuthStatusAsync } from '@/lib/codex-cli-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const status = await codexCliAuthStatusAsync();
  return NextResponse.json(status, { status: status.error ? 500 : 200 });
}

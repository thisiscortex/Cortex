import { NextResponse } from 'next/server';
import { claudeCliAuthStatusAsync } from '@/lib/claude-cli-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const status = await claudeCliAuthStatusAsync();
  return NextResponse.json(status, { status: status.error ? 500 : 200 });
}

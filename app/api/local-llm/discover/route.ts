import { NextResponse } from 'next/server';
import { discoverLocalRuntimes } from '@/lib/local-llm-runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const runtimes = await discoverLocalRuntimes();
  return NextResponse.json({ runtimes });
}

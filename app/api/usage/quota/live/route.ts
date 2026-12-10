import { NextResponse } from 'next/server';
import { readLiveUsageQuota } from '@/lib/usage/quota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const provider = new URL(req.url).searchParams.get('provider');
  if (provider !== 'claude' && provider !== 'codex' && provider !== 'meta') {
    return NextResponse.json({ error: 'Unknown live quota provider' }, { status: 400 });
  }
  return NextResponse.json(await readLiveUsageQuota(provider), {
    headers: { 'Cache-Control': 'no-store' },
  });
}

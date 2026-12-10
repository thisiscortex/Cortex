import { NextResponse } from 'next/server';
import { buildUsageQuota, getUsageScanSnapshot } from '@/lib/usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const refresh = url.searchParams.get('refresh') === '1';
    const provider = url.searchParams.get('provider') || undefined;
    if (provider !== undefined && provider !== 'codex' && provider !== 'claude' && provider !== 'antigravity') {
      return NextResponse.json({ error: 'Unknown quota provider' }, { status: 400 });
    }
    const index = getUsageScanSnapshot();
    return NextResponse.json(await buildUsageQuota(index, { refresh, provider }));
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not load usage quota' }, { status: 500 });
  }
}

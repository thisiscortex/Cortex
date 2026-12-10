import { NextResponse } from 'next/server';
import { buildUsageSessionRows, getUsageScanState } from '@/lib/usage';
import type { UsageProvider } from '@/lib/usage/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const { index, scanning } = getUsageScanState({
      refresh: url.searchParams.get('refresh') === '1',
    });
    const provider = usageProviderFromQuery(url.searchParams.get('provider'));
    const rows = buildUsageSessionRows(index, {
      project: url.searchParams.get('project'),
      day: url.searchParams.get('day'),
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to'),
      provider,
    });
    return NextResponse.json({
      rows,
      ...(scanning ? { scanning } : {}),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not load usage sessions' }, { status: 500 });
  }
}

function usageProviderFromQuery(value: string | null): UsageProvider | null {
  return value === 'claude' || value === 'codex' || value === 'meta' || value === 'antigravity' ? value : null;
}

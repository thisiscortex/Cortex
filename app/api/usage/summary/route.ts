import { NextResponse } from 'next/server';
import { buildUsageSummary, getUsageScanState } from '@/lib/usage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const { index, scanning } = getUsageScanState({
      refresh: url.searchParams.get('refresh') === '1',
    });
    const summary = buildUsageSummary(index, {
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to'),
      groupBy: url.searchParams.get('groupBy') as any,
    });
    return NextResponse.json(scanning ? { ...summary, scanning } : summary);
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not load usage summary' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { getBotLogs, getBotStatus } from '@/lib/bot-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const accountId = new URL(req.url).searchParams.get('accountId') || undefined;
  try {
    const { running } = getBotStatus(accountId);
    return NextResponse.json({ running, logs: getBotLogs(64 * 1024, accountId) });
  } catch {
    return NextResponse.json({ running: false, logs: '' }, { status: 404 });
  }
}

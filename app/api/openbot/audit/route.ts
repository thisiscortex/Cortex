import { NextResponse } from 'next/server';
import { readAudit } from '@/lib/openbot-audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const limit = Number(params.get('limit'));
  const botId = params.get('botId') || undefined;
  return NextResponse.json({
    rows: readAudit(Number.isInteger(limit) && limit > 0 ? Math.min(limit, 1000) : 200, botId),
  });
}

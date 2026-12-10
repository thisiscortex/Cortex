import { NextResponse } from 'next/server';
import { BotGroupRefreshError, refreshBotGroups } from '@/lib/bot-manager';
import { accountantAccountIdFromRequest } from '@/lib/accountant-scope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const accountId = accountantAccountIdFromRequest(req, body);
    const { groupCount } = await refreshBotGroups(accountId);
    return NextResponse.json({ ok: true, accountId, groupCount });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = error instanceof BotGroupRefreshError ? error.status : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}

import { NextResponse } from 'next/server';
import { getTelegramBotStatus, startTelegramBot, stopTelegramBot } from '@/lib/telegram-bot-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(getTelegramBotStatus());
}

export async function POST(req: Request) {
  const { action } = await req.json();
  if (action === 'start') return NextResponse.json(startTelegramBot());
  if (action === 'stop') return NextResponse.json(stopTelegramBot());
  return NextResponse.json({ ok: false, error: 'Unknown action' }, { status: 400 });
}

import { NextResponse } from 'next/server';
import { getTelegramBotLogs, getTelegramBotStatus } from '@/lib/telegram-bot-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const { running } = getTelegramBotStatus();
  return NextResponse.json({ running, logs: getTelegramBotLogs() });
}

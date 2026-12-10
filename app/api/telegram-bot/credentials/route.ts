import { NextResponse } from 'next/server';
import {
  clearTelegramSession,
  getTelegramCredentialsView,
  saveTelegramCredentials,
  TelegramConfigError,
} from '@/lib/telegram-config';
import { getTelegramBotStatus, stopTelegramBot } from '@/lib/telegram-bot-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET never returns api_hash — only whether one is stored. See lib/telegram-config.ts.
export async function GET() {
  return NextResponse.json({ credentials: getTelegramCredentialsView() });
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    return NextResponse.json({ credentials: saveTelegramCredentials(body) });
  } catch (error) {
    const message = error instanceof TelegramConfigError
      ? error.message
      : 'Could not save the Telegram credentials.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/** Unlink the account: stop the sidecar first, then forget the stored login. */
export async function DELETE(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (getTelegramBotStatus().running) stopTelegramBot();
  clearTelegramSession({ revokeCredentials: body?.revokeCredentials === true });
  return NextResponse.json({ credentials: getTelegramCredentialsView() });
}

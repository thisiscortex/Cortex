import { NextResponse } from 'next/server';
import { submitTelegramPassword } from '@/lib/telegram-bot-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Telegram two-step verification. The password is forwarded straight to the
// waiting sidecar over its private IPC channel: it is never written to disk,
// never logged, and never echoed back in the response.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password) {
    return NextResponse.json({ ok: false, error: 'Enter your Telegram two-step verification password.' }, { status: 400 });
  }
  const result = submitTelegramPassword(password);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}

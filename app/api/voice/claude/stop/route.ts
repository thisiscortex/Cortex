import { NextResponse } from 'next/server';
import { stopClaudeVoiceCall } from '@/lib/voice/claude-native/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const handle = typeof body.handle === 'string' ? body.handle : '';
  return NextResponse.json({ ok: stopClaudeVoiceCall(handle) });
}

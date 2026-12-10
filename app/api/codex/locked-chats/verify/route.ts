import { NextResponse } from 'next/server';
import {
  codexVerifyLockedChatsPin,
  lockedChatsErrorResponse,
  parseLockedChatsPin,
} from '@/lib/codex-locked-chats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Checks the account PIN. The PIN is in the POST body (never a URL) and is not
// logged or stored.
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    await codexVerifyLockedChatsPin(parseLockedChatsPin(body?.pin));
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = lockedChatsErrorResponse(error);
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}

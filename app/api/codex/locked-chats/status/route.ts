import { NextResponse } from 'next/server';
import { codexLockedChatsStatus, lockedChatsErrorResponse } from '@/lib/codex-locked-chats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Whether the ChatGPT account has a locked-chats PIN. No PIN is read or sent.
export async function GET() {
  try {
    return NextResponse.json(await codexLockedChatsStatus(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = lockedChatsErrorResponse(error);
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}

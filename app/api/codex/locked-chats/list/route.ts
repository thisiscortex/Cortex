import { NextResponse } from 'next/server';
import {
  codexListLockedConversations,
  lockedChatsErrorResponse,
  parseLockedChatsPin,
} from '@/lib/codex-locked-chats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Titles of the account's locked chats. POST so the PIN is never in a URL.
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const items = await codexListLockedConversations(parseLockedChatsPin(body?.pin));
    return NextResponse.json({ items }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = lockedChatsErrorResponse(error);
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}

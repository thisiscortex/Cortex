import { NextResponse } from 'next/server';
import {
  codexLockConversation,
  codexUnlockConversation,
  lockedChatsErrorResponse,
  parseLockedChatsPin,
} from '@/lib/codex-locked-chats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

async function run(
  req: Request,
  { params }: RouteContext,
  action: (conversationId: string, pin: string) => Promise<void>,
) {
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    await action(id, parseLockedChatsPin(body?.pin));
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { status, body } = lockedChatsErrorResponse(error);
    return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}

// Lock this ChatGPT chat (account-level, server-side). Body: { pin }.
export function POST(req: Request, context: RouteContext) {
  return run(req, context, codexLockConversation);
}

// Unlock it again: ChatGPT's "unlock permanently". Body: { pin }.
export function DELETE(req: Request, context: RouteContext) {
  return run(req, context, codexUnlockConversation);
}

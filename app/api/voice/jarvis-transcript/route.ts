import fs from 'node:fs';
import { NextResponse } from 'next/server';
import { chatLockForTarget, readChatLockConversation, withMaterializedChatLock } from '@/lib/chat-lock/service';
import { appendClaudeVoiceTalk } from '@/lib/engines/claude-voice-talk';
import { appendCodexThreadRecord, codexSessionSlug } from '@/lib/engines/codex';
import { resolveSessionPath } from '@/lib/sessions';
import { upsertVoiceHistory } from '@/lib/voice/history-service';
import { validVoiceHistoryTurn } from '@/lib/voice/history-store';
import { jarvisLiveRecordBlock, jarvisLiveTalk } from '@/lib/voice/jarvis-live/talk-note';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Message = { role: 'user' | 'assistant'; text: string };
type Target = { provider: 'claude' | 'codex'; slug: string; sessionId: string };

const isMessage = (value: unknown): value is Message => {
  const item = value as Message | null;
  return (item?.role === 'user' || item?.role === 'assistant') && typeof item.text === 'string' && item.text.length > 0 && item.text.length <= 20_000;
};

const isAction = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 300;

function targetOf(body: { provider?: unknown; slug?: unknown; sessionId?: unknown } | null): Target | null {
  const provider = body?.provider === 'claude' ? 'claude' : body?.provider === 'codex' || body?.provider === undefined ? 'codex' : null;
  const slug = typeof body?.slug === 'string' ? body.slug : '';
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
  return provider && slug && sessionId ? { provider, slug, sessionId } : null;
}

/** Refuses a locked chat, and an identity that is not a session of its provider. */
function checkTarget(target: Target): NextResponse | null {
  if (chatLockForTarget(target)) {
    readChatLockConversation(target);
    return null;
  }
  const found = target.provider === 'codex'
    ? codexSessionSlug(target.sessionId) === target.slug
    : fs.existsSync(resolveSessionPath(target.slug, target.sessionId) || '');
  return found ? null : NextResponse.json({ error: 'Session not found' }, { status: 404 });
}

function failure(error: unknown) {
  const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 500;
  return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not add the transcript' },
    { status: status >= 400 && status <= 599 ? status : 500 });
}

/** One line of a running Jarvis Live conversation, shown in the chat that started it as it is said. */
export async function PUT(request: Request) {
  const body = await request.json().catch(() => null) as { provider?: unknown; slug?: unknown; sessionId?: unknown; line?: unknown } | null;
  const target = targetOf(body);
  const line = body?.line;
  if (!target || !validVoiceHistoryTurn(line) || !isMessage(line)) {
    return NextResponse.json({ error: 'Invalid transcript line' }, { status: 400 });
  }
  try {
    const refused = checkTarget(target);
    if (refused) return refused;
    upsertVoiceHistory(target.provider, target.slug, target.sessionId, { id: line.id, role: line.role, text: line.text, timestamp: line.timestamp });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}

/**
 * Tells the Codex or Claude chat that started Jarvis Live what happened there. The chat view
 * already shows the lines (PUT), so this is a record for the model that the chat does not show.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { provider?: unknown; slug?: unknown; sessionId?: unknown; messages?: unknown; actions?: unknown } | null;
  const target = targetOf(body);
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const actions = Array.isArray(body?.actions) ? body.actions : [];
  if (!target || !(messages.length || actions.length)
    || messages.length > 200 || !messages.every(isMessage) || actions.length > 200 || !actions.every(isAction)) {
    return NextResponse.json({ error: 'Invalid transcript' }, { status: 400 });
  }
  try {
    const refused = checkTarget(target);
    if (refused) return refused;
    const talk = jarvisLiveTalk(messages, actions);
    if (target.provider === 'claude') {
      await withMaterializedChatLock(target, () => appendClaudeVoiceTalk({ slug: target.slug, sessionId: target.sessionId, text: talk }));
    } else {
      await appendCodexThreadRecord(target.sessionId, jarvisLiveRecordBlock(talk));
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}

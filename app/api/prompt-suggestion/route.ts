import { NextResponse } from 'next/server';
import {
  cancelPromptSuggestion,
  isPromptSuggestionProvider,
  takePromptSuggestion,
} from '@/lib/prompt-suggestions';
import { promptSuggestionsEnabled } from '@/lib/prompt-suggestions-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 2 * 1024;
const SESSION_ID_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,199}$/;
// Codex `thread/sample` is capped at 30 s by app-server; a held Claude CLI
// sends its suggestion within seconds of the turn's result.
const WAIT_MS = { claude: 20_000, codex: 35_000 } as const;

async function readTarget(request: Request): Promise<{ provider: 'claude' | 'codex'; sessionId: string } | null> {
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return null;
  let body: unknown;
  try { body = JSON.parse(text); } catch { return null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { provider, sessionId } = body as Record<string, unknown>;
  if (!isPromptSuggestionProvider(provider) || typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return null;
  return { provider, sessionId };
}

/**
 * Waits for the predicted next message of the session's last finished turn and
 * consumes it: `{ suggestion: string | null }`. Closing the request (the user
 * started typing or sent) cancels a suggestion that is still being made.
 */
export async function POST(request: Request) {
  const target = await readTarget(request);
  if (!target) return NextResponse.json({ error: 'provider (claude|codex) and sessionId are required' }, { status: 400, headers });
  if (!promptSuggestionsEnabled()) return NextResponse.json({ suggestion: null, enabled: false }, { headers });
  const onAbort = () => cancelPromptSuggestion(target.provider, target.sessionId);
  request.signal.addEventListener('abort', onAbort, { once: true });
  try {
    const suggestion = await takePromptSuggestion(target.provider, target.sessionId, {
      timeoutMs: WAIT_MS[target.provider],
      signal: request.signal,
    });
    return NextResponse.json({ suggestion, enabled: true }, { headers });
  } finally {
    request.signal.removeEventListener('abort', onAbort);
  }
}

/** Drops the session's pending or unread suggestion (the user moved on). */
export async function DELETE(request: Request) {
  const target = await readTarget(request);
  if (!target) return NextResponse.json({ error: 'provider (claude|codex) and sessionId are required' }, { status: 400, headers });
  cancelPromptSuggestion(target.provider, target.sessionId);
  return NextResponse.json({ ok: true }, { headers });
}

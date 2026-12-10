import { codexSessionSlug } from '@/lib/engines/codex';
import { readCortexSessionMetadata } from '@/lib/session-metadata/store';
import { resolveSessionDirectory } from '@/lib/engines/session-directory';
import { cwdToSlug } from '@/lib/sessions';
import { readSessionCatalog } from '@/lib/session-catalog/service';
import fs from 'node:fs';
import { voiceHistoryFile } from '@/lib/voice/history-store';
import { NextResponse } from 'next/server';
import { normalizeEngineKind, getEngine } from '@/lib/engines';
import { chatLockForTarget, readChatLockConversation } from '@/lib/chat-lock/service';
import { existingRealtimeExecutorIdentity } from '@/lib/voice/realtime-executor-session';
import { readVoiceHistory } from '@/lib/voice/history-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const provider = normalizeEngineKind(params.get('provider'));
  const slug = params.get('slug') || '', sessionId = params.get('sessionId') || '';
  const before = params.has('before') ? Number(params.get('before')) : null;
  if (!provider || !slug || slug.length > 512 || !sessionId || sessionId.length > 512
    || (before !== null && (!Number.isSafeInteger(before) || before < 0))) {
    return NextResponse.json({ error: 'Invalid voice history identity' }, { status: 400 });
  }
  try {
    let canonicalSlug = slug;
    const target = { provider, slug, sessionId };
    if (chatLockForTarget(target)) readChatLockConversation(target);
    else if (!fs.existsSync(voiceHistoryFile(provider, sessionId))) {
      // No content exists to authorize or disclose. Avoid a full provider
      // parse for every ordinary session that has never used voice.
      return NextResponse.json({ rows: [], before: null }, { headers: { 'Cache-Control': 'no-store' } });
    } else {
      // This is a read boundary, not an executor start: prove the exact
      // provider file and its own metadata before considering a full inventory.
      getEngine(provider).readSession(slug, sessionId);
      const nativeSlug = provider === 'codex' ? codexSessionSlug(sessionId) : null;
      const saved = readCortexSessionMetadata({ provider, sessionId });
      const catalogBound = readSessionCatalog(provider)?.rows.some(row => row.sessionId === sessionId && row.slug === slug);
      let bound = nativeSlug === slug || saved?.slug === slug || (!!saved?.cwd && cwdToSlug(saved.cwd) === slug) || catalogBound;
      if (!bound) {
        const directory = resolveSessionDirectory(provider, slug, sessionId).cwd;
        bound = !!directory && cwdToSlug(directory) === slug;
      }
      if (!bound) {
        const identity = existingRealtimeExecutorIdentity(provider, slug, sessionId);
        if (!identity) return NextResponse.json({ error: 'The voice history session was not found' }, { status: 404 });
        canonicalSlug = identity.slug;
      } else canonicalSlug = nativeSlug || saved?.slug || slug;
    }
    const all = readVoiceHistory(provider, canonicalSlug, sessionId);
    const end = Math.min(before ?? all.length, all.length);
    let start = end, bytes = 128;
    while (start > 0 && end-start < 200) {
      const added = Buffer.byteLength(JSON.stringify(all[start-1]), 'utf8') + 128;
      if (bytes + added > 2 * 1024 * 1024) {
        if (start === end) return NextResponse.json({ error: 'This voice record exceeds the history response limit.' }, { status: 413 });
        break;
      }
      bytes += added; start--;
    }
    return NextResponse.json({ rows: all.slice(start, end).map((row, index) => ({ ...row, sequence: start + index + 1 })), before: start || null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 500;
    return NextResponse.json({ error: status === 423 ? 'Unlock this conversation to read voice history.' : 'Could not read voice history.' }, { status: status >= 400 && status <= 599 ? status : 500 });
  }
}

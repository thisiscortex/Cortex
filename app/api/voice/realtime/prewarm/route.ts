import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { resolveAgentTurnConfig } from '@/lib/agent-models';
import { isCliUpdateRunningForEngine } from '@/lib/cli-update-manager';
import { normalizeEngineKind } from '@/lib/engines';
import { appendInstallLog } from '@/lib/install-log';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';
import { tryAcquireSessionTurn } from '@/lib/session-turn-gate';
import { listRealtimeVoices } from '@/lib/voice/codex-realtime-session';
import { validRealtimeDirectory } from '@/lib/voice/realtime-start-validation';
import { existingRealtimeExecutorIdentity, existingRealtimeSpeechSessionContext, sameRealtimeDirectory } from '@/lib/voice/realtime-executor-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PREWARM_WINDOW_MS = 4 * 60_000;
const PREWARM_KEYS_MAX = 32;
const RUNTIME_KEY = '__cortexRealtimePrewarm';

function recentPrewarms(): Map<string, number> {
  const root = globalThis as typeof globalThis & { [RUNTIME_KEY]?: Map<string, number> };
  root[RUNTIME_KEY] ||= new Map<string, number>();
  return root[RUNTIME_KEY];
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const provider = normalizeEngineKind(body.provider);
  if (provider === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta voice preparation must be started from Cortex.' },
      { status: 403 },
    );
  }
  const cwd = validRealtimeDirectory(body.cwd);
  if (!provider || !cwd) {
    return NextResponse.json({ error: 'provider and an existing cwd are required' }, { status: 400 });
  }
  if (isCliUpdateRunningForEngine(provider) || isCliUpdateRunningForEngine('codex')) {
    return NextResponse.json({ ok: false, code: 'cli_update_in_progress' }, { status: 409 });
  }

  // Optional orientation is scoped to a provider-owned existing session, never
  // a renderer-provided message array or an arbitrary cwd. A miss queues one
  // bounded background summary and does not delay voice discovery/start.
  const slug = typeof body.slug === 'string' && body.slug.length <= 512 ? body.slug : '';
  const sessionId = typeof body.sessionId === 'string' && body.sessionId.length <= 512 ? body.sessionId : '';
  if (body.prepareContext === true && slug && sessionId) {
    try {
      const identity = existingRealtimeExecutorIdentity(provider, slug, sessionId);
      if (identity && sameRealtimeDirectory(cwd, identity.cwd)) {
        existingRealtimeSpeechSessionContext(provider, identity.slug, sessionId, identity.cwd);
      }
    } catch { /* Optional memory must not prevent ordinary voice preparation. */ }
  }

  const now = Date.now();
  const key = `${provider}\u0000${cwd}`;
  const recent = recentPrewarms();
  for (const [entry, at] of recent) {
    if (now - at >= PREWARM_WINDOW_MS) recent.delete(entry);
  }
  const warmedAt = recent.get(key);
  if (warmedAt !== undefined) {
    // Touch recency without extending the four-minute rate-limit window.
    recent.delete(key);
    recent.set(key, warmedAt);
    return NextResponse.json({ ok: true, cached: true });
  }

  const id = randomUUID();
  const providerLease = tryAcquireSessionTurn(provider, `realtime-prewarm:${id}`, `realtime-prewarm:${id}`);
  const codexLease = provider === 'codex'
    ? null
    : tryAcquireSessionTurn('codex', `realtime-speech-prewarm:${id}`, `realtime-speech-prewarm:${id}`);
  if (!providerLease || (provider !== 'codex' && !codexLease)) {
    providerLease?.release();
    codexLease?.release();
    return NextResponse.json({ ok: false, code: 'realtime_prewarm_busy' }, { status: 409 });
  }

  recent.delete(key);
  recent.set(key, now);
  while (recent.size > PREWARM_KEYS_MAX) recent.delete(recent.keys().next().value as string);

  void Promise.allSettled([
    listRealtimeVoices(cwd),
    resolveAgentTurnConfig(provider, undefined, undefined),
    resolveAgentTurnConfig('codex', undefined, 'low'),
  ]).then((results) => {
    const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failure) {
      recent.delete(key);
      appendInstallLog(
        'voice-realtime',
        'voice',
        `prewarm failed provider=${provider}: ${failure.reason instanceof Error ? failure.reason.message : String(failure.reason)}`,
      );
    }
  }).finally(() => {
    codexLease?.release();
    providerLease.release();
  });

  return NextResponse.json({ ok: true, cached: false });
}

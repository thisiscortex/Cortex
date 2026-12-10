import { NextResponse } from 'next/server';
import { getAgentContextWindow } from '@/lib/agent-config';
import { acquireContextCompaction } from '@/lib/context-control-registry';
import { contextCapability } from '@/lib/context-compaction';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import type { ContextStatus } from '@/lib/engines/types';
import { loadSettings } from '@/lib/settings';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';
import { tryAcquireSessionTurn } from '@/lib/session-turn-gate';
import { hasActiveTurnForSession } from '@/lib/turn-control-registry';
import type { ChatMessage } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const provider = providerFromRequest(req);
  try {
    const engine = getEngine(provider);
    const providerStatus = engine.getContextStatus
      ? await engine.getContextStatus({ slug, sessionId })
      : null;
    // Authoritative provider facts do not need a full transcript estimate.
    const messages = providerStatus?.source === 'provider'
      ? []
      : engine.readSession(slug, sessionId).messages;
    return NextResponse.json({
      provider,
      sessionId,
      context: contextStatus(provider, messages, !!engine.compactContext, providerStatus),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Could not read context status' }, { status: error?.status || 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const queryProvider = normalizeEngineKind(new URL(req.url).searchParams.get('provider'));
  if (queryProvider === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta context compression must be started from Cortex.' },
      { status: 403 },
    );
  }
  const body = await req.json().catch(() => ({}));
  const provider = providerFromRequest(req, body?.provider);
  if (provider === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta context compression must be started from Cortex.' },
      { status: 403 },
    );
  }
  const capability = contextCapability(provider);
  const engine = getEngine(provider);
  if (!capability.manual || !engine.compactContext) {
    return NextResponse.json({
      error: capability.unsupportedReason || 'Context compression is not supported for this provider.',
      code: 'context_compaction_unsupported',
    }, { status: 422 });
  }
  if (hasActiveTurnForSession(provider, sessionId)) {
    return NextResponse.json({
      error: 'Stop the active response before compressing this session.',
      code: 'turn_in_progress',
    }, { status: 409 });
  }
  if (provider === 'codex' || provider === 'meta' || provider === 'local') {
    try {
      if (getEngine(provider).readSession(slug, sessionId).activeTurn === true) {
        const providerLabel = provider === 'meta' ? 'Meta' : provider === 'local' ? 'Local' : 'Codex';
        return NextResponse.json({ error: `${providerLabel} is still active in another client.`, code: 'external_turn_in_progress' }, { status: 409 });
      }
    } catch (error: any) {
      const notFound = provider === 'meta'
        ? 'This Meta chat could not be found.'
        : provider === 'local'
          ? 'This Local chat could not be found.'
          : 'This Codex chat could not be found.';
      return NextResponse.json({ error: error?.message || notFound }, { status: error?.status || 404 });
    }
  }

  const focus = typeof body?.focus === 'string' ? body.focus.trim().slice(0, 2_000) : '';
  const sessionTurnLease = tryAcquireSessionTurn(provider, sessionId, `context:${crypto.randomUUID()}`);
  if (!sessionTurnLease) {
    return NextResponse.json({
      error: 'Another turn is already running for this session. Stop it or wait before compressing context.',
      code: 'session_turn_in_progress',
    }, { status: 409 });
  }
  let release: (() => void) | undefined;
  try {
    release = acquireContextCompaction(provider, sessionId);
    const result = await engine.compactContext({ slug, sessionId, focus: focus || undefined, signal: req.signal });
    let status = contextStatus(
      provider,
      engine.readSession(slug, sessionId).messages,
      true,
      engine.getContextStatus ? await engine.getContextStatus({ slug, sessionId }) : null,
    );
    if (result.status) {
      status = {
        ...status,
        ...result.status,
        limitTokens: result.status.limitTokens || status.limitTokens,
      };
    }
    return NextResponse.json({ ok: true, provider, sessionId: result.sessionId || sessionId, context: status });
  } catch (error: any) {
    return NextResponse.json({
      error: error?.message || 'Context compression failed.',
      code: typeof error?.code === 'string' ? error.code : undefined,
    }, { status: error?.status || 502 });
  } finally {
    release?.();
    sessionTurnLease.release();
  }
}

function providerFromRequest(req: Request, bodyProvider?: unknown) {
  return normalizeEngineKind(typeof bodyProvider === 'string' ? bodyProvider : new URL(req.url).searchParams.get('provider'))
    || loadSettings().defaultProvider;
}

function contextStatus(
  provider: ReturnType<typeof providerFromRequest>,
  messages: ChatMessage[],
  canCompact: boolean,
  providerStatus?: ContextStatus | null,
): ContextStatus {
  const settings = loadSettings();
  const model = settings.agentModelByProvider[provider] || '';
  const capability = contextCapability(provider);
  const fallback: ContextStatus = {
    usedTokens: estimateContextTokens(messages),
    limitTokens: getAgentContextWindow(provider, model),
    source: 'transcript-estimate',
    // Session provenance can narrow a provider-wide capability (for example,
    // Muse-owned Meta history), including when token usage is only estimated.
    canCompact: canCompact && capability.manual && providerStatus?.canCompact !== false,
    automaticCompaction: capability.automatic && providerStatus?.automaticCompaction !== false,
    unsupportedReason: providerStatus?.unsupportedReason || capability.unsupportedReason,
  };
  if (!providerStatus || providerStatus.source !== 'provider') return fallback;
  return {
    ...fallback,
    ...providerStatus,
    limitTokens: providerStatus.limitTokens || fallback.limitTokens,
    canCompact: fallback.canCompact,
    automaticCompaction: fallback.automaticCompaction,
    unsupportedReason: fallback.unsupportedReason,
  };
}

function estimateContextTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => {
    let characters = message.role.length + message.text.length + (message.thinking?.length || 0);
    if (message.toolUses?.length) {
      try { characters += JSON.stringify(message.toolUses).length; } catch { /* display estimate only */ }
    }
    return sum + Math.ceil(characters / 4) + (message.images?.length || 0) * 1_000;
  }, 0);
}

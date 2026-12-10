import os from 'os';
import path from 'path';
import { NextResponse } from 'next/server';
import { hostControlledTurnSelection, resolveAgentTurnConfig } from '@/lib/agent-models';
import {
  claudeCliLoginRequiredPayload,
  isClaudeCliLoginRequiredFailure,
} from '@/lib/claude-cli-auth';
import {
  codexCliLoginRequiredPayload,
  isCodexCliLoginRequiredError,
} from '@/lib/codex-cli-auth';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { isLikelyLocalFixableError, type FixableProvider } from '@/lib/fixable-error';
import { normalizeIncident } from '@/lib/self-debug/schema';
import { normalizeFeatureIncident } from '@/lib/self-debug/features';
import { buildDiagnosisPrompt, claimDiagnosticAttempt } from '@/lib/self-debug/diagnosis';
import { readBoundedJsonObject } from '@/lib/meta-model-api/request-security';
import { isInterruptError, registerInterrupt, unregisterInterrupt } from '@/lib/interrupt-registry';
import { loadSettings } from '@/lib/settings';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DIAGNOSTIC_PROVIDERS: Record<EngineKind, FixableProvider> = {
  claude: 'claude', codex: 'codex', meta: 'meta', local: 'local',
  antigravity: 'claude', grok: 'claude', kimi: 'claude',
};

type ErrorFixContext = {
  message?: string;
  code?: string;
  stack?: string;
  operation?: string;
  source?: string;
  url?: string;
  cwd?: string;
  provider?: string;
  slug?: string;
  sessionId?: string;
  recentMessages?: unknown;
  [key: string]: unknown;
};

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try { body = await readBoundedJsonObject(req, 256 * 1024, 'Error fix'); }
  catch (error: any) { return NextResponse.json({ error: error.message }, { status: error.status || 400 }); }
  if (body.intent !== undefined && body.intent !== 'diagnose') {
    return NextResponse.json({ error: 'Unknown error-fix intent.' }, { status: 400 });
  }
  const diagnose = body.intent === 'diagnose';
  if (diagnose && Buffer.byteLength(JSON.stringify(body)) > 64 * 1024) {
    return NextResponse.json({ error: 'The diagnosis request is too large.' }, { status: 413 });
  }
  if (diagnose && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({ error: 'Diagnosis must be requested from Cortex.' }, { status: 403 });
  }
  const incident = normalizeFeatureIncident(body.diagnostics) || normalizeIncident(body.diagnostics);
  if (diagnose && !incident) {
    return NextResponse.json({ error: 'A scoped diagnostic incident is required.' }, { status: 422 });
  }
  const context = normalizeErrorContext(body.errorContext);
  if (!diagnose && !isLikelyLocalFixableError(context)) {
    return NextResponse.json(
      { error: 'This error does not have a clear local repair action.' },
      { status: 422 },
    );
  }
  const settings = loadSettings();
  const selectedProvider = normalizeEngineKind(typeof body.provider === 'string' ? body.provider : undefined)
    || normalizeEngineKind(context.provider) || settings.defaultProvider;
  const providerKind = diagnose ? DIAGNOSTIC_PROVIDERS[selectedProvider]
    : selectedProvider === 'antigravity' ? 'claude' : selectedProvider;
  if (providerKind === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta repair attempts must be started from Cortex.' },
      { status: 403 },
    );
  }

  const cwd = diagnose ? process.cwd() : resolveCwd(body.cwd || context.cwd);
  const selection = hostControlledTurnSelection(
    providerKind,
    { model: body.model, reasoning: body.reasoning },
    settings,
  );
  let prompt: string;
  try { prompt = diagnose ? buildDiagnosisPrompt(body.diagnosticMessage ?? context.message, incident!, body.language) : buildFixPrompt({
    providerKind,
    cwd,
    context,
    slug: typeof body.slug === 'string' ? body.slug : context.slug,
    sessionId: typeof body.sessionId === 'string' ? body.sessionId : context.sessionId,
    recentMessages: Array.isArray(body.recentMessages) ? body.recentMessages : context.recentMessages,
  }); } catch (error: any) { return NextResponse.json({ error: error.message }, { status: error.status || 503 }); }

  const releaseDiagnosis = diagnose ? claimDiagnosticAttempt(incident!) : undefined;
  if (releaseDiagnosis === null) {
    return NextResponse.json({ error: 'A diagnosis for this session is already running.' }, { status: 409 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let streamClosed = false;
      const send = (obj: unknown) => {
        if (streamClosed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
        } catch {
          streamClosed = true;
        }
      };
      const closeStream = () => {
        if (streamClosed) return;
        streamClosed = true;
        try {
          controller.close();
        } catch {
          // The client may have disconnected.
        }
      };

      const turnId = crypto.randomUUID();
      const interruptSignal = registerInterrupt(turnId);
      const deadline = new AbortController();
      const timeout = diagnose ? setTimeout(() => deadline.abort(), 5 * 60_000) : null;
      const signal = diagnose ? AbortSignal.any([interruptSignal, deadline.signal]) : interruptSignal;
      const onAbort = () => {
        streamClosed = true;
      };
      req.signal.addEventListener('abort', onAbort, { once: true });
      send({ type: 'turn', turnId });

      try {
        const { model, reasoning } = await resolveAgentTurnConfig(providerKind, selection.model, selection.reasoning, { cortexChat: !diagnose });
        // An abandoned pre-start request must not launch a new provider process.
        if (deadline.signal.aborted) throw new Error('Diagnosis deadline reached.');
        if (signal.aborted || req.signal.aborted) { send({ type: 'stopped' }); return; }
        const result = await getEngine(providerKind).runTurn({
          chatGptWebAccess: 'cortex-chat',
          prompt,
          cwd,
          model,
          reasoning,
          onDelta: (text) => send({ type: 'delta', text }),
          onEvent: (event) => send(event),
          permissionMode: diagnose ? 'plan' : 'full',
          ...(diagnose ? { onApproval: async () => 'deny' as const } : {}),
          signal,
        });
        if (signal.aborted) throw new Error('Attempt interrupted before completion.');
        send({
          type: 'done',
          reply: result.reply,
          slug: result.slug,
          sessionId: result.sessionId,
          ...(diagnose ? { diagnosticOnly: true } : {}),
        });
      } catch (e: any) {
        if (deadline.signal.aborted) {
          send({ type: 'error', code: 'diagnosis_timeout', error: 'The diagnosis reached its five-minute limit.' });
        } else if (isInterruptError(e) || interruptSignal.aborted) {
          send({ type: 'stopped' });
        } else if (providerKind === 'claude' && await isClaudeCliLoginRequiredFailure(e)) {
          send({ type: 'auth_required', provider: 'claude_cli', ...claudeCliLoginRequiredPayload(e?.message) });
        } else if (providerKind === 'codex' && isCodexCliLoginRequiredError(e)) {
          send({ type: 'auth_required', provider: 'codex_cli', ...codexCliLoginRequiredPayload(e?.message) });
        } else {
          send({
            type: 'error',
            error: e?.message || 'Fix attempt failed',
            code: typeof e?.code === 'string' ? e.code : undefined,
          });
        }
      } finally {
        if (timeout !== null) clearTimeout(timeout);
        releaseDiagnosis?.();
        req.signal.removeEventListener('abort', onAbort);
        unregisterInterrupt(turnId);
        closeStream();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}

function resolveCwd(value: unknown): string {
  const raw = typeof value === 'string' && value.trim()
    ? value.trim().replace(/^~(?=$|\/)/, os.homedir())
    : process.cwd();
  return path.resolve(raw);
}

function normalizeErrorContext(value: unknown): ErrorFixContext {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Record<string, unknown>;
  const out: ErrorFixContext = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (entry == null) continue;
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      out[key] = entry;
    } else if (Array.isArray(entry)) {
      out[key] = entry.slice(0, 20);
    } else if (typeof entry === 'object') {
      out[key] = entry;
    }
  }
  return out;
}

function buildFixPrompt({
  providerKind,
  cwd,
  context,
  slug,
  sessionId,
  recentMessages,
}: {
  providerKind: Exclude<EngineKind, 'antigravity'>;
  cwd: string;
  context: ErrorFixContext;
  slug?: unknown;
  sessionId?: unknown;
  recentMessages?: unknown;
}): string {
  const payload = {
    provider: providerKind,
    cwd,
    slug: typeof slug === 'string' ? slug : undefined,
    sessionId: typeof sessionId === 'string' ? sessionId : undefined,
    error: context,
    recentMessages: sanitizeRecentMessages(recentMessages),
  };
  return [
    'You are running inside Cortex on the user machine because the user clicked "Fix with LLM" on an app error.',
    '',
    'Act directly. Diagnose the error, inspect the local project/app state, make the smallest appropriate fix, and run a lightweight verification if possible.',
    'Do not ask for confirmation before normal file edits or shell commands for this repair turn. If the issue is auth, missing credentials, or requires a user-owned external decision, explain that clearly instead of fabricating a fix.',
    'Preserve unrelated user changes. Avoid broad refactors. In your final answer, report what changed and how it was verified.',
    '',
    'Error context:',
    JSON.stringify(payload, null, 2),
  ].join('\n');
}

function sanitizeRecentMessages(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.slice(-8).map((item) => {
    if (!item || typeof item !== 'object') return item;
    const msg = item as Record<string, unknown>;
    return {
      role: typeof msg.role === 'string' ? msg.role : undefined,
      text: typeof msg.text === 'string' ? msg.text.slice(0, 4000) : undefined,
      timestamp: typeof msg.timestamp === 'string' || typeof msg.timestamp === 'number' ? msg.timestamp : undefined,
    };
  });
}

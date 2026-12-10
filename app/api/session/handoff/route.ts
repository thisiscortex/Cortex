import { NextResponse } from 'next/server';
import { normalizeEngineKind } from '@/lib/engines';
import { approvalTurnSessionId, handoffWindowForTurn, requestMandatoryApproval, sendTurnHandoffEvent } from '@/lib/approval-registry';
import { internalBrowserCapabilitySessionId } from '@/lib/internal-browser-capability';
import { SESSION_FORK_CAPABILITIES } from '@/lib/session-fork/registry';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import { cliUpdateProviderForEngine, getInstalledCliInfo } from '@/lib/cli-update-manager';
import { metaModelApiCredentialStatus, metaModelApiFeatureEnabled } from '@/lib/meta-model-api/config';
import { metaAccessMode } from '@/lib/meta-model-api/access-mode';
import { museCodeStatus } from '@/lib/meta-model-api/muse-code-host';
import { reportServerError } from '@/lib/observability/server';
import { beginFeatureRecord, featureStage, finishFeatureRecord } from '@/lib/self-debug/feature-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const turnId = request.headers.get('X-Cortex-Turn-Id') || '';
  const capability = request.headers.get('X-Cortex-Capability') || '';
  const sessionId = internalBrowserCapabilitySessionId(capability, new URL(request.url).origin);
  const turn = turnId && sessionId && approvalTurnSessionId(turnId) === sessionId
    ? activeTurnSnapshot(turnId) : null;
  if (!turn || turn.stopRequested || !handoffWindowForTurn(turnId)) {
    return NextResponse.json({ error: 'Handoff needs an active Cortex window turn.' }, { status: 403 });
  }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const targetProvider = normalizeEngineKind(typeof body?.targetProvider === 'string' ? body.targetProvider : null);
  const mode = body?.mode === undefined ? 'fork' : body.mode;
  const prompt = body?.prompt === undefined ? '' : body.prompt;
  const autoStart = body?.autoStart === undefined ? true : body.autoStart;
  if (!targetProvider || (mode !== 'fork' && mode !== 'continue')
    || typeof prompt !== 'string' || prompt.length > 4000 || typeof autoStart !== 'boolean') {
    return NextResponse.json({ error: 'Invalid handoff target, mode, prompt or autoStart.' }, { status: 400 });
  }
  const record = beginFeatureRecord({ feature: 'session-operation', operationId: crypto.randomUUID(), provider: turn.provider,
    slug: turn.slug || 'pending', sessionId: turn.sessionId || sessionId || 'pending' }, 'session-handoff');
  featureStage(record, 'authority_validated', { provider: turn.provider, targetProvider, mode });
  const fail = (code: string, error: string, status: number, report = false) => {
    finishFeatureRecord(record, 'failed', { code, status });
    if (report) reportServerError(new Error(error), { operation: 'request', route: '/api/session/handoff', method: 'POST',
      provider: turn.provider, code, status, category: 'operational' });
    return NextResponse.json({ error, code, diagnosticContext: record }, { status });
  };
  try {
    if (SESSION_FORK_CAPABILITIES[turn.provider].sourceSnapshot !== 'available'
      || SESSION_FORK_CAPABILITIES[targetProvider].portableTarget !== 'available') {
      return fail('handoff_provider_unsupported', 'This provider pair cannot hand off a conversation.', 400);
    }
    const metaReady = targetProvider !== 'meta' || (metaAccessMode() === 'subscription'
      ? (await museCodeStatus()).connected : metaModelApiCredentialStatus().configured);
    if (targetProvider === 'meta' && (!metaModelApiFeatureEnabled() || !metaReady)) {
      return fail('handoff_target_unavailable', 'Meta Model API is not configured for a target session.', 409);
    }
    const targetCli = cliUpdateProviderForEngine(targetProvider);
    if (targetCli && !(await getInstalledCliInfo(targetCli)).installed) {
      return fail('handoff_target_unavailable', `${targetCli} CLI is not installed.`, 409);
    }
    featureStage(record, 'target_provider_ready', { provider: turn.provider, targetProvider, mode });
    if (!handoffWindowForTurn(turnId)) return fail('handoff_window_unavailable', 'Handoff needs the Cortex window.', 403);
    featureStage(record, 'approval_requested', { provider: turn.provider, targetProvider, mode });
    const decision = await requestMandatoryApproval(turnId, {
      kind: 'tool',
      title: `Continue this chat in ${targetProvider}?`,
      command: `cortex.session_handoff ${mode} ${targetProvider}`,
      reason: 'This opens another provider session and may use its quota.',
      body: prompt ? `First message: ${prompt.slice(0, 4000)}` : undefined,
      signature: `session-handoff:${turnId}:${targetProvider}:${mode}`,
      source: 'provider-mcp',
    });
    if (decision !== 'allow') return fail('approval_denied', 'Handoff approval was denied.', 403);
    if (!activeTurnSnapshot(turnId) || activeTurnSnapshot(turnId)?.stopRequested || !sendTurnHandoffEvent(turnId, {
      type: 'handoff', id: turnId, targetProvider, mode, prompt, autoStart,
    })) return fail('handoff_source_ended', 'The source turn ended before the handoff could be queued.', 409);
    featureStage(record, 'handoff_queued', { provider: turn.provider, targetProvider, mode });
    finishFeatureRecord(record, 'succeeded');
    return NextResponse.json({ queued: true, message: `Handoff to ${targetProvider} queued; it opens when this turn ends. Reply briefly that it is queued, then end this turn.` });
  } catch (error) {
    finishFeatureRecord(record, 'failed', { code: 'handoff_failed', status: 500 });
    reportServerError(error, { operation: 'request', route: '/api/session/handoff', method: 'POST', provider: turn.provider,
      code: 'handoff_failed', status: 500, category: 'operational' });
    return NextResponse.json({ error: 'The handoff failed before it could be queued.', code: 'handoff_failed', diagnosticContext: record }, { status: 500 });
  }
}

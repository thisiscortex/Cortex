import { ensureSharedCuaDriverProvisioned } from '@/lib/cua-driver/provision';
import { resolveBackendWithPriority } from '@/lib/computer-backend';
import { availableBackend, prefersSkyreverse } from '@/lib/skyreverse-runtime';
import { REALTIME_APPROVAL_TURN_PREFIX } from '@/lib/cortex-turn-authority';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { AgentModelOption } from '@/lib/agent-config';
import { resolveAgentTurnConfig } from '@/lib/agent-models';
import {
  rebindApprovalTurnSession,
  registerApprovalTurn,
  requestApproval,
  unregisterApprovalTurn,
} from '@/lib/approval-registry';
import { isCliUpdateRunningForEngine } from '@/lib/cli-update-manager';
import { appendInstallLog } from '@/lib/install-log';
import { renderCortexVoiceCapabilityBrief } from '@/lib/cortex-skills/registry';
import { normalizeEngineKind } from '@/lib/engines';
import { cortexBuilderEnabledForCwd } from '@/lib/cortex-builder-mcp';
import { codexProjectForCwd } from '@/lib/engines/codex';
import type { EngineKind, PermissionMode, ReasoningLevel } from '@/lib/engines/types';
import { isPermissionMode } from '@/lib/permission-mode';
import {
  DEFAULT_PONYTAIL_MODE,
  isPonytailMode,
  ponytailSupportedForProvider,
} from '@/lib/ponytail';
import { adoptScopedSessionSettings, findRawSessionBackend, getScopedSessionSettings, getSessionSettings, setScopedSessionSettings } from '@/lib/session-settings';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { tryAcquireSessionTurn } from '@/lib/session-turn-gate';
import { loadSettings } from '@/lib/settings';
import { installedSessionAppMcpAvailable } from '@/lib/appstore/engine/mcp';
import { CAPFORGE_PRODUCT_ID } from '@/lib/appstore';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';
import {
  BUSINESS_CALL_OPENING_TRIGGER,
  INBOUND_CALL_OPENING_TRIGGER,
  businessCallRealtimeSpeechPrompt,
  inboundCallRealtimeSpeechPrompt,
  assertRealtimeSessionStartActive,
  listRealtimeVoices,
  publishRealtimeHostEvent,
  publishRealtimeTimeline,
  releaseRealtimeSessionStart,
  reserveRealtimeSessionStart,
  startRealtimeSession,
  stopRealtimeSession,
  realtimeVoicesCacheState,
  withRealtimeSessionStartLock,
} from '@/lib/voice/codex-realtime-session';
import { ensurePublisher } from '../../../../../scripts/computer-mcp/screen-stream-cache.mjs';
import { defaultRealtimeVoice, realtimeHandoffModeFromEnv } from '@/lib/voice/codex-realtime-protocol';
import { beginRealtimeTimeline } from '@/lib/voice/realtime-timeline';
import { freshProviderDraftInitialItems } from '@/lib/voice/realtime-relay-tools';
import { validRealtimeDirectory } from '@/lib/voice/realtime-start-validation';
import { balancedVoiceReasoning, coerceVoiceReasoning, resolveVoiceModel } from '@/lib/voice/routing';
import { realtimeExecutorPickerSelection } from '@/lib/voice/executor-model-selection';
import {
  existingRealtimeExecutorContinuation,
  existingRealtimeExecutorDirectory,
  existingRealtimeExecutorIdentity,
  existingRealtimeSpeechSessionContext,
  persistedRealtimeExecutorTurnActive,
  sameRealtimeDirectory,
} from '@/lib/voice/realtime-executor-session';
import {
  isFreshRealtimeVoiceDraft,
  usesNativeRealtimeExecutor,
  normalizeVoiceFilterPreset,
  normalizeVoiceModePreference,
} from '@/lib/voice/types';
import {
  composeRealtimePrompt,
  normalizeRealtimePersona,
  realtimeInitialItems,
  voiceFilterForRealtimePersona,
} from '@/lib/voice/persona';
import {
  CINEMATIC_BASE_VOICE,
  realtimeVoiceNameForSettings,
} from '@/lib/voice/voice-profile';
import {
  consumeBusinessCallRealtimeDeviceMediaStart,
  releaseBusinessCallRealtimeDeviceMediaForRealtimeStart,
  type BusinessCallRealtimeDeviceMediaStartLease,
} from '@/lib/local-concierge/business-realtime-media';
import { startClaudeBusinessCall, stopClaudeBusinessCall } from '@/lib/local-concierge/claude-call';
import { callRecordingEnabled } from '@/lib/voice/call-recording-setting';
import { callIntro, callSoul, callTask } from '@/lib/voice/call-soul-setting';
import { callTaskFolder, callTaskScope } from '@/lib/voice/call-voice-setting';
import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import type { CampaignOwner } from '@/lib/local-concierge/types';
import { windowsInboundRuntime } from '@/lib/local-concierge/inbound/windows/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SDP_CHARS = 128 * 1024;
const APPROVAL_TURN_PREFIX = REALTIME_APPROVAL_TURN_PREFIX;
const BUSINESS_CALL_MEDIA_START_HEADER = 'x-cortex-business-call-media-start';
// Match the renderer's brief goodbye tail. The agent result tool is still the
// only normal-completion decision; this merely gives that already-spoken
// goodbye time to leave the call before Cortex begins exact native teardown.
const BUSINESS_CALL_AGENT_COMPLETION_TAIL_MS = 1_200;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Closes whichever service is speaking on this call generation. */
async function stopCallSpeech(sessionId: string, startAttemptId: string): Promise<void> {
  stopClaudeBusinessCall(sessionId, startAttemptId);
  await stopRealtimeSession(sessionId, { cancelPendingStarts: false, startAttemptId });
}

// An inbound caller has no verified number here, so it gets the shared files only.
function callTasks(owner: CampaignOwner, campaignId: string | null) {
  const tasks = callTaskFolder();
  if (!tasks) return null;
  const number = campaignId ? localConciergeRuntime().coordinator.directCallNumber(owner, campaignId) : null;
  return callTaskScope(tasks, number);
}

/**
 * Claude voice on a sealed call. The caller has already validated the request
 * shape and origin; the one-use media grant is consumed here exactly as for
 * Codex Realtime, and no chat, project or tool is attached to the call.
 */
async function startClaudeCall(input: {
  grant: Parameters<typeof consumeBusinessCallRealtimeDeviceMediaStart>[0];
  sdp: string;
  language: unknown;
  timezone: unknown;
  signal: AbortSignal;
}): Promise<Response> {
  const lease = consumeBusinessCallRealtimeDeviceMediaStart(input.grant);
  if (!lease) return businessCallCapabilityRequired();
  const { sessionId, startAttemptId } = input.grant;
  const inbound = lease.kind === 'inbound';
  const recordCall = !inbound && callRecordingEnabled();
  const short = (value: unknown) => typeof value === 'string' && value.length <= 80 ? value : undefined;
  // A language the brief names wins over the renderer's locale for recognition.
  const briefLanguage = /BCP-47\)[^A-Za-z]{0,6}([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?)/.exec(lease.callBrief)?.[1];
  try {
    await stopRealtimeSession(sessionId, { cancelPendingStarts: false });
    const started = await startClaudeBusinessCall({
      sessionId,
      startAttemptId,
      owner: lease.owner,
      campaignId: lease.campaignId,
      attemptId: lease.attemptId,
      kind: inbound ? 'inbound' : 'business',
      inboundPlatform: lease.inboundPlatform,
      sdp: input.sdp,
      prompt: inbound
        ? inboundCallRealtimeSpeechPrompt(lease.inboundPlatform ?? 'macos', callSoul(), callIntro())
        : businessCallRealtimeSpeechPrompt(lease.callBrief, recordCall, callSoul(), callTask()),
      opening: inbound ? INBOUND_CALL_OPENING_TRIGGER : BUSINESS_CALL_OPENING_TRIGGER,
      language: briefLanguage ?? short(input.language),
      timezone: short(input.timezone),
      signal: input.signal,
      tasks: callTasks(lease.owner, inbound ? null : lease.campaignId),
      onBusinessCompletion: () => requestAgentOwnedBusinessCallCompletion({ lease, sessionId, startAttemptId }),
      onInboundCompletion: ({ result, transcript }) => requestAgentOwnedInboundCallCompletion({
        lease, sessionId, startAttemptId, result, transcript,
      }),
    });
    return NextResponse.json({ ...started, recordCall }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    releaseBusinessCallRealtimeDeviceMediaForRealtimeStart({ sessionId, startAttemptId });
    const message = error instanceof Error ? error.message : 'Claude voice could not start the call.';
    logRealtimeVoiceFailure('claude_call_start_failed', message);
    return NextResponse.json({ error: message, code: 'claude_voice_unavailable' }, { status: 503 });
  }
}

/**
 * Do not make a completed call depend on a renderer event stream. The result
 * tool is delivered to this server-held Realtime session, so it can hand the
 * same exact owner/campaign/attempt scope directly to the coordinator. No
 * result text crosses this callback, and it cannot choose or create an
 * outcome; the coordinator rereads the agent-recorded result itself.
 */
function requestAgentOwnedBusinessCallCompletion(input: {
  lease: BusinessCallRealtimeDeviceMediaStartLease;
  sessionId: string;
  startAttemptId: string;
}): void {
  void (async () => {
    await delay(BUSINESS_CALL_AGENT_COMPLETION_TAIL_MS);
    try {
      const campaign = await localConciergeRuntime().coordinator.completeAutomatedBusinessCall(
        input.lease.owner,
        input.lease.campaignId,
      );
      if (campaign.status !== 'confirmed' && campaign.status !== 'exhausted') return;
      appendInstallLog('voice-realtime', 'voice', 'business-call-completion-handoff terminal=true');
      // If the renderer event reader is healthy, it has already muted and
      // destroyed this generation. If it stalled, closing this exact server
      // generation after the verified Phone end prevents an orphaned relay
      // without ever touching a newer call on the same owner session.
      await stopCallSpeech(input.sessionId, input.startAttemptId);
    } catch {
      // The renderer's event remains an idempotent teardown notification. A
      // failed native proof is deliberately not converted into a host-made
      // completion or an unverified hangup claim.
      appendInstallLog('voice-realtime', 'voice', 'business-call-completion-handoff terminal=false');
    }
  })();
}

/** The inbound result tool already validated its payload inside the isolated
 * speech session. This server-held handoff writes the private note and ends
 * the exact native operation; the renderer cannot invent either action. */
function requestAgentOwnedInboundCallCompletion(input: {
  lease: BusinessCallRealtimeDeviceMediaStartLease;
  sessionId: string;
  startAttemptId: string;
  result: Parameters<ReturnType<typeof localConciergeRuntime>['inbound']['complete']>[0]['result'];
  transcript: Parameters<ReturnType<typeof localConciergeRuntime>['inbound']['complete']>[0]['transcript'];
}): void {
  void (async () => {
    if (input.lease.inboundPlatform === 'windows') {
      await delay(BUSINESS_CALL_AGENT_COMPLETION_TAIL_MS);
      let terminal = false;
      try {
        await windowsInboundRuntime().completeFromAgent(input.lease);
        terminal = true;
      } catch { }
      appendInstallLog('voice-realtime', 'voice', `windows-inbound-completion-handoff terminal=${terminal}`);
      try {
        await stopCallSpeech(input.sessionId, input.startAttemptId);
      } catch { }
      return;
    }
    try {
      await localConciergeRuntime().inbound.complete({
        sessionId: input.sessionId,
        result: input.result,
        transcript: input.transcript,
      });
      await stopCallSpeech(input.sessionId, input.startAttemptId);
      appendInstallLog('voice-realtime', 'voice', 'inbound-call-completion-handoff terminal=true');
    } catch {
      appendInstallLog('voice-realtime', 'voice', 'inbound-call-completion-handoff terminal=false');
    }
  })();
}

function approvalTurnId(sessionId: string): string {
  // Calls can overlap briefly while an old keepalive Stop settles. Give each
  // approval registry owner a generation so late cleanup from call A cannot
  // unregister call B's pending approvals for the same durable session.
  return `${APPROVAL_TURN_PREFIX}${sessionId}:${randomUUID()}`;
}

function isRealtimeAccessDenied(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return /voice session access denied|\b403\s+forbidden\b/i.test(message);
}

function logRealtimeVoiceFailure(code: string, message: string): void {
  appendInstallLog('voice-realtime', 'voice', `start failed [${code}]: ${message}`);
}

function normalizedSlug(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2_048) return '';
  try {
    return decodeURIComponent(value.trim());
  } catch {
    return '';
  }
}

function requestedPermissionMode(value: unknown): PermissionMode {
  return isPermissionMode(value)
    ? value
    : loadSettings().permissionMode;
}

/**
 * A business-call bearer is also bound to the exact loopback web origin that
 * received it. `Origin` is deliberately required here rather than inferred
 * from a renderer field, and must describe this route itself (not merely any
 * syntactically valid localhost URL).
 */
function businessCallRequestOrigin(req: Request): string | null {
  const origin = req.headers.get('origin');
  const rawHost = req.headers.get('host');
  if (!origin || origin.includes(',') || !rawHost) return null;
  try {
    const route = new URL(req.url);
    const parsed = new URL(origin);
    const hostname = route.hostname.toLowerCase();
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(hostname)) return null;
    // Next rewrites 127.0.0.1 to localhost in `req.url`, so the Origin is
    // matched to the Host header, and only the port to the route URL.
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) return null;
    if (parsed.origin !== origin || parsed.protocol !== route.protocol
      || rawHost !== parsed.host || parsed.port !== route.port) return null;
    return origin;
  } catch {
    return null;
  }
}

function businessCallCapabilityRequired(): NextResponse {
  return NextResponse.json(
    {
      error: 'Business-call realtime requires a coordinator-minted attempt capability.',
      code: 'business_call_attempt_required',
    },
    { status: 403 },
  );
}

type ExecutorRejection = {
  message: string;
  code: 'executor_session_missing' | 'executor_cwd_mismatch' | 'session_busy';
  status: 400 | 409;
};

function validateExecutorSession(provider: EngineKind, slug: string, sessionId: string, cwd: string): ExecutorRejection | null {
  if (isFreshRealtimeVoiceDraft(provider, sessionId)) return null;
  if (!slug || sessionId.startsWith('draft-voice-')) {
    return { message: 'Realtime voice requires an existing local provider session', code: 'executor_session_missing', status: 400 };
  }
  const providerCwd = existingRealtimeExecutorDirectory(provider, slug, sessionId);
  if (!providerCwd) {
    return { message: 'The selected executor session was not found', code: 'executor_session_missing', status: 400 };
  }
  if (!sameRealtimeDirectory(providerCwd, cwd)) {
    return { message: 'The realtime working directory does not match the executor session', code: 'executor_cwd_mismatch', status: 400 };
  }
  if (provider === 'codex' && persistedRealtimeExecutorTurnActive(provider, slug, sessionId)) {
    return { message: 'The selected Codex session already has an active external turn', code: 'session_busy', status: 409 };
  }
  return null;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const bodyRecord = body && typeof body === 'object' && !Array.isArray(body)
    ? body as Record<string, unknown>
    : null;
  const workbenchMemory = typeof bodyRecord?.workbenchMemory === 'string'
    ? bodyRecord.workbenchMemory.slice(0, 16_384)
    : '';
  const businessStartToken = req.headers.get(BUSINESS_CALL_MEDIA_START_HEADER);
  const hasBusinessCallClaim = businessStartToken !== null
    || bodyRecord?.mode === 'business-call'
    || (bodyRecord !== null && Object.prototype.hasOwnProperty.call(bodyRecord, 'businessCallRouteId'));
  // A renderer, provider MCP, or ordinary realtime client cannot select this
  // route by naming a mode. All three fields are required and the bearer is
  // later consumed against the exact session/start generation/route id.
  if (
    hasBusinessCallClaim
    && (
      !bodyRecord
      || bodyRecord.mode !== 'business-call'
      || typeof bodyRecord.businessCallRouteId !== 'string'
      || !/^bcrm1_[A-Za-z0-9_-]{43}$/.test(bodyRecord.businessCallRouteId)
      || typeof businessStartToken !== 'string'
      || !/^bcrs1_[A-Za-z0-9_-]{43}$/.test(businessStartToken)
    )
  ) {
    return businessCallCapabilityRequired();
  }
  const businessCallMedia = hasBusinessCallClaim
    ? {
      startToken: businessStartToken!,
      routeId: bodyRecord!.businessCallRouteId as string,
      rendererOrigin: businessCallRequestOrigin(req),
    }
    : null;
  if (businessCallMedia && !businessCallMedia.rendererOrigin) return businessCallCapabilityRequired();
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const provider = body.provider === undefined ? 'codex' : normalizeEngineKind(body.provider);
  if (provider === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta live voice must be started from Cortex.' },
      { status: 403 },
    );
  }
  let slug = normalizedSlug(body.slug);
  // The business shell never gets the renderer's project directory. Its
  // session holder creates a fresh empty relay directory after proof consume.
  // `process.cwd()` is host-selected only; do not substitute body.cwd here.
  const cwd = businessCallMedia ? process.cwd() : validRealtimeDirectory(body.cwd) || '';
  const sdp = typeof body.sdp === 'string' ? body.sdp : '';
  const requestedVoice = typeof body.voice === 'string' ? body.voice.trim() : '';
  const surface = typeof body.surface === 'string' ? body.surface.trim() || undefined : undefined;
  const bodyVoiceFilter = normalizeVoiceFilterPreset(body.voiceFilter);
  const freshDraft = !businessCallMedia && provider ? isFreshRealtimeVoiceDraft(provider, sessionId) : false;
  // This lookup preserves ordinary Realtime settings behavior. The isolated
  // branch below explicitly ignores every setting before it reaches its child.
  const persistedSettings = provider && sessionId
    ? getScopedSessionSettings({ provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId })
    : getSessionSettings(sessionId);
  if (freshDraft && body.ponytailMode !== undefined && !isPonytailMode(body.ponytailMode)) {
    return NextResponse.json({ error: 'ponytailMode must be off, lite, full, or ultra' }, { status: 400 });
  }
  const ponytailMode = businessCallMedia || !provider || !ponytailSupportedForProvider(provider)
    ? DEFAULT_PONYTAIL_MODE
    : freshDraft && isPonytailMode(body.ponytailMode)
      ? body.ponytailMode
      : persistedSettings.ponytailMode;
  const voicePersona = freshDraft
    ? normalizeRealtimePersona(body.voicePersona)
    : persistedSettings.voicePersona;
  const voiceFilter = freshDraft ? bodyVoiceFilter : persistedSettings.voiceFilter;
  const personalityVoiceFilter = voiceFilterForRealtimePersona(voicePersona, voiceFilter);
  // Voice conversion is not allowed to silently replace the live DSP path.
  // Until stage-04 installs an end-to-end evidence record and conversion
  // session, an explicit request remains persisted but this call uses the
  // shipped cinematic fallback.
  const effectiveVoiceFilter = personalityVoiceFilter === 'voice-conversion'
    ? 'cinematic'
    : personalityVoiceFilter;
  const voiceMode = normalizeVoiceModePreference(body.voiceMode);
  const permissionMode = freshDraft
    ? requestedPermissionMode(body.permissionMode)
    : persistedSettings.permissionMode;
  const cortexBuilder = cortexBuilderEnabledForCwd(
    businessCallMedia ? null : cwd,
    body.cortexBuilder === true || persistedSettings.cortexBuilder,
  ) && !businessCallMedia;
  const requestedStartAttemptId = typeof body.startAttemptId === 'string' ? body.startAttemptId.trim() : '';
  if (businessCallMedia && !/^bcrsa1_[A-Za-z0-9_-]{43}$/.test(requestedStartAttemptId)) {
    return businessCallCapabilityRequired();
  }
  const startAttemptId = businessCallMedia
    ? requestedStartAttemptId
    : /^[a-zA-Z0-9._:-]{1,128}$/.test(requestedStartAttemptId)
      ? requestedStartAttemptId
      : randomUUID();
  const timeline = beginRealtimeTimeline('start', startAttemptId);
  timeline.mark('s0');

  if (
    !provider
    || !sessionId
    || sessionId.length > 512
    || (!businessCallMedia && !cwd)
    || !sdp.startsWith('v=')
    || sdp.length > MAX_SDP_CHARS
  ) {
    timeline.finish('failed', { reason: 'invalid-input' });
    return NextResponse.json({ error: 'sessionId, an existing cwd, and a valid SDP offer are required' }, { status: 400 });
  }
  if (businessCallMedia && body.callVoice === 'claude') {
    return startClaudeCall({
      grant: {
        startToken: businessCallMedia.startToken,
        provider,
        sessionId,
        startAttemptId,
        routeId: businessCallMedia.routeId,
        rendererOrigin: businessCallMedia.rendererOrigin!,
      },
      sdp,
      language: body.language,
      timezone: body.timezone,
      signal: req.signal,
    });
  }

  // The identity the renderer actually asked to talk to. A start that still
  // carries a `draft-voice-` id after a session was already minted and
  // announced is the renderer failing to adopt, which is invisible from the
  // server's own continuity line (that one reports the speech thread).
  appendInstallLog('voice-realtime', 'voice', [
    `start-request provider=${provider}`,
    `sessionId=${sessionId}`,
    `slug=${slug || '(none)'}`,
    `freshDraft=${freshDraft}`,
    `surface=${surface || '(none)'}`,
    `reqComputer=${body.computerControl === true}`,
    `reqDive=${body.dive === true}`,
  ].join(' '));

  if (!businessCallMedia && !freshDraft) {
    const identity = existingRealtimeExecutorIdentity(provider, slug, sessionId);
    if (identity) slug = identity.slug;
  }
  const invalidExecutor = businessCallMedia ? null : validateExecutorSession(provider, slug, sessionId, cwd);
  if (invalidExecutor) {
    timeline.finish('failed', { reason: invalidExecutor.code });
    logRealtimeVoiceFailure(invalidExecutor.code, invalidExecutor.message);
    return NextResponse.json(
      { error: invalidExecutor.message, code: invalidExecutor.code },
      { status: invalidExecutor.status },
    );
  }
  const executorContinuation = businessCallMedia || freshDraft
    ? null
    : existingRealtimeExecutorContinuation(provider, slug, sessionId);
  if (isCliUpdateRunningForEngine(provider) || isCliUpdateRunningForEngine('codex')) {
    timeline.finish('failed', { reason: 'cli-update' });
    logRealtimeVoiceFailure('cli_update_in_progress', 'A required provider CLI update is in progress.');
    return NextResponse.json({
      error: 'A required provider CLI is being updated. Wait for it to finish before starting realtime voice.',
      code: 'cli_update_in_progress',
    }, { status: 409 });
  }

  const turnId = approvalTurnId(sessionId);
  const startReservation = reserveRealtimeSessionStart(sessionId, startAttemptId);
  // Model/voice discovery invokes provider CLIs before the long-lived speech
  // session exists. Publish provider-wide leases now so an About update cannot
  // replace either executable in that window.
  const executorPreflightLease = businessCallMedia
    ? null
    : tryAcquireSessionTurn(
      provider,
      `realtime-preflight:${startAttemptId}`,
      `realtime-preflight:${startAttemptId}`,
    );
  const speechPreflightLease = businessCallMedia || provider === 'codex'
    ? null
    : tryAcquireSessionTurn(
      'codex',
      `realtime-speech-preflight:${startAttemptId}`,
      `realtime-speech-preflight:${startAttemptId}`,
    );
  if (!businessCallMedia && (!executorPreflightLease || (provider !== 'codex' && !speechPreflightLease))) {
    executorPreflightLease?.release();
    speechPreflightLease?.release();
    releaseRealtimeSessionStart(startReservation);
    timeline.finish('failed', { reason: 'preflight-busy' });
    // This path used to return silently. A renderer that retries then looks
    // like an endless "loading" with nothing on disk explaining why, so name
    // the gate that refused.
    logRealtimeVoiceFailure('realtime_start_busy', [
      `preflight refused: executorLease=${!!executorPreflightLease}`,
      `speechLease=${provider === 'codex' ? 'n/a' : !!speechPreflightLease}`,
      `provider=${provider} session=${sessionId}`,
    ].join(' '));
    return NextResponse.json(
      { error: 'Realtime voice is already starting.', code: 'realtime_start_busy' },
      { status: 409 },
    );
  }

  let businessCallMediaArmed = false;
  try {
    assertRealtimeSessionStartActive(startReservation);
    const relayProvider = !businessCallMedia && !usesNativeRealtimeExecutor(provider);
    const speechSessionContext = relayProvider && !freshDraft
      ? existingRealtimeSpeechSessionContext(provider, slug, sessionId, cwd)
      : [];
    if (speechSessionContext.length) {
      appendInstallLog('voice-realtime', 'voice', [
        `session-context provider=${provider}`,
        `session=${sessionId}`,
        `items=${speechSessionContext.length - 1}`,
        `chars=${speechSessionContext.reduce((sum, item) => sum + item.text.length, 0)}`,
      ].join(' '));
    }
    // The executor's session model is the chat picker's persisted selection for
    // this provider, the same value a typed turn sends. The non-selectable
    // catalog below keeps ChatGPT Web models out of voice.
    const pickerSelection = relayProvider ? realtimeExecutorPickerSelection(provider) : null;
    const voicesCache = realtimeVoicesCacheState();
    const [voicesResult, executorResult, relayResult] = await Promise.allSettled([
      listRealtimeVoices(cwd, { isolatedBusinessCall: businessCallMedia !== null }).then((value) => {
        timeline.mark('s1', {
          voicesCache,
          terminationDeferred: voicesCache !== 'hit',
        });
        return value;
      }),
      relayProvider ? resolveAgentTurnConfig(provider, pickerSelection?.model, pickerSelection?.reasoning) : null,
      relayProvider ? resolveAgentTurnConfig('codex', undefined, 'low') : null,
    ]);
    if (voicesResult.status === 'rejected') throw voicesResult.reason;
    if (executorResult.status === 'rejected') throw executorResult.reason;
    if (relayResult.status === 'rejected') throw relayResult.reason;
    const voices = voicesResult.value;
    const executor = executorResult.value;
    const relay = relayResult.value;
    timeline.mark('s2', { discoveryCalls: relayProvider ? 3 : 1 });
    assertRealtimeSessionStartActive(startReservation);
    const presetVoice = !businessCallMedia && effectiveVoiceFilter === 'cinematic' && voices.v1.includes(CINEMATIC_BASE_VOICE)
      ? CINEMATIC_BASE_VOICE
      : defaultRealtimeVoice(voices);
    // Business calls use only the server-selected default; the renderer's
    // requested voice is not authority over this isolated session.
    const voice = businessCallMedia ? presetVoice : requestedVoice || presetVoice;
    // WebRTC v3 preserves the v1 Codex Voice name set. V2 uses a different
    // realtime protocol and cannot be selected for this transport.
    if (!voices.v1.includes(voice as typeof voices.v1[number])) {
      timeline.finish('failed', { reason: 'voice-unavailable' });
      return NextResponse.json({ error: 'The selected realtime voice is unavailable for the current session' }, { status: 400 });
    }

    // Read before the call starts: a fresh draft's row moves once it gets its thread.
    const computerBackend = availableBackend(resolveBackendWithPriority(provider, findRawSessionBackend(provider, sessionId), prefersSkyreverse()));

    let executorModel: string | undefined;
    let executorReasoning: ReasoningLevel | undefined;
    let executorFullModel: string | undefined;
    let executorFullReasoning: ReasoningLevel | undefined;
    let executorBalancedReasoning: ReasoningLevel | undefined;
    let executorModelOptions: AgentModelOption[] | undefined;
    let relayModel: string | undefined;
    let relayReasoning: ReasoningLevel | undefined;
    if (relayProvider && executor && relay) {
      executorModel = resolveVoiceModel(provider, executor.catalog.models, executor.model);
      executorReasoning = executor.reasoning
        ? coerceVoiceReasoning(
          executor.catalog.models.find((option) => option.value === executorModel),
          'low',
        )
        : undefined;
      // Preserve the conversation's selected model separately. The app-wide
      // voice setting then chooses between it and the fast model per executor
      // turn, instead of receiving the fast model through both branches.
      executorFullModel = executor.model;
      executorFullReasoning = executor.reasoning;
      executorBalancedReasoning = balancedVoiceReasoning(
        executor.catalog.models.find((option) => option.value === executor.model),
        executor.reasoning,
      );
      // Kept so a picker change during the call can be validated per executor
      // turn without another catalog discovery on the speech path.
      executorModelOptions = executor.catalog.models;
      relayModel = resolveVoiceModel('codex', relay.catalog.models, relay.model);
      const routerOption = relay.catalog.models.find((option) => option.value === relayModel);
      relayReasoning = routerOption?.reasoningLevels.length
        ? coerceVoiceReasoning(routerOption, 'low')
        : undefined;
    }

    const appSettings = businessCallMedia ? null : loadSettings();
    const cortexVoicePrompt = appSettings?.cortexVoicePrompt || null;
    const requestedBrowserOwner = typeof bodyRecord?.browserWorkspaceOwner === 'string'
      ? bodyRecord.browserWorkspaceOwner.trim()
      : '';
    const browserWorkspaceOwner = !businessCallMedia && provider && (
      requestedBrowserOwner.startsWith(`session:${provider}:`)
      || requestedBrowserOwner.startsWith(`conversation:draft:${provider}:`)
    ) && requestedBrowserOwner.length <= 512 && !/[\s\x00-\x1f\x7f]/.test(requestedBrowserOwner)
      ? requestedBrowserOwner
      : provider ? `session:${provider}:${sessionId}` : '';
    // Existing sessions are authorized exclusively by their server-owned
    // settings. A fresh draft has no row yet, so carry the same explicit tool
    // toggles that its first typed `/api/session/new` turn would receive.
    // The Computer toggle can also be flipped while this start is still in
    // flight: that PATCH lands on the draft row, which the start must not erase.
    const computerControl = !businessCallMedia && !!provider && (freshDraft
      ? body.computerControl === true
        || getScopedSessionSettings({ provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId }).computerControl
      : getScopedSessionSettings({ provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId }).computerControl);
    if (!businessCallMedia && !computerControl && (body.computerControl === true || body.dive === true)) {
      throw Object.assign(new Error('Computer Use is off for this session. Enable Computer and retry.'), {
        status: 409, code: 'computer_control_off',
      });
    }
    if (freshDraft && computerControl) {
      await ensureSharedCuaDriverProvisioned({ trigger: 'session-opt-in' });
    }
    const obsidian = !businessCallMedia && (freshDraft ? body.obsidian === true : persistedSettings.obsidian);
    const capforge = !businessCallMedia
      && installedSessionAppMcpAvailable(CAPFORGE_PRODUCT_ID, provider ?? undefined)
      && (freshDraft ? body.capforge === true : persistedSettings.capforge);
    const freshDraftSessionSettings = {
      permissionMode,
      ponytailMode,
      computerControl,
      obsidian,
      capforge,
      voiceMode,
      // `voice` may be the Auto/Cinematic choice resolved for this call.
      // Persist only an explicit picker choice so Auto remains Auto.
      voiceName: realtimeVoiceNameForSettings(requestedVoice),
      voiceFilter,
      voicePersona,
    };
    if (freshDraft && provider) {
      setScopedSessionSettings({
        provider,
        providerHomeKey: sessionCatalogHomeIdentity(provider),
        sessionId,
      }, freshDraftSessionSettings);
    }
    const persistAdoptedExecutorSettings = (canonicalSessionId: string) => {
      if (businessCallMedia) return;
      if (!provider) return;
      const providerHomeKey = sessionCatalogHomeIdentity(provider);
      const targetIdentity = { provider, providerHomeKey, sessionId: canonicalSessionId } as const;
      const currentSettings = getScopedSessionSettings({ provider, providerHomeKey, sessionId });
      const adoptedSettings = { ...freshDraftSessionSettings, computerControl: currentSettings.computerControl };
      try {
        if (freshDraft) {
          adoptScopedSessionSettings({ provider, providerHomeKey, sessionId }, targetIdentity, adoptedSettings);
        } else {
          // Carry the draft's live settings over without materializing
          // defaults: getScopedSessionSettings fills an untouched backend
          // with CUA, and persisting that would pin every voice session to
          // CUA and defeat the Skyreverse priority lane. An explicit backend
          // choice copies over untouched.
          const { computerBackend: _defaultedBackend, ...liveSettings } = currentSettings;
          setScopedSessionSettings(
            targetIdentity,
            findRawSessionBackend(provider, sessionId) === undefined
              ? liveSettings
              : currentSettings,
          );
        }
      } finally {
        rebindApprovalTurnSession(turnId, canonicalSessionId, {
          settingsIdentity: targetIdentity,
          adoptLegacySettings: false,
        });
      }
    };
    let businessCallLease: BusinessCallRealtimeDeviceMediaStartLease | null = null;
    const started = await withRealtimeSessionStartLock(sessionId, async () => {
      assertRealtimeSessionStartActive(startReservation);
      if (businessCallMedia) {
        const lease = consumeBusinessCallRealtimeDeviceMediaStart({
          startToken: businessCallMedia.startToken,
          provider,
          sessionId,
          startAttemptId,
          routeId: businessCallMedia.routeId,
          rendererOrigin: businessCallMedia.rendererOrigin!,
        });
        if (!lease) {
          throw Object.assign(
            new Error('Business-call realtime requires a valid coordinator-minted media capability.'),
            { code: 'business_call_attempt_required', status: 403 },
          );
        }
        businessCallMediaArmed = true;
        businessCallLease = lease;
      }
      const businessCompletionLease = businessCallLease;
      await stopRealtimeSession(sessionId, { cancelPendingStarts: false });
      assertRealtimeSessionStartActive(startReservation);
      if (isCliUpdateRunningForEngine(provider) || isCliUpdateRunningForEngine('codex')) {
        throw Object.assign(new Error('A required provider CLI update is in progress.'), { status: 409 });
      }
      // Recheck after async discovery and immediately before arming. This is a
      // best-effort cross-process guard in addition to Cortex's atomic local
      // lease; provider-owned rollout state has no cross-process CAS primitive.
      if (
        !businessCallMedia
        &&
        provider === 'codex'
        && !freshDraft
        && persistedRealtimeExecutorTurnActive(provider, slug, sessionId)
      ) {
        throw Object.assign(new Error('The selected Codex session already has an active external turn.'), { status: 409, code: 'session_busy' });
      }
      if (!businessCallMedia) {
        unregisterApprovalTurn(turnId, 'deny');
        registerApprovalTurn({
          turnId,
          sessionId,
          settingsIdentity: { provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId },
          permissionMode,
          send: (event) => { publishRealtimeHostEvent(sessionId, 'approval', event as Record<string, unknown>); },
        });
      }
      // Dive warms the shared screen publisher at call start (best-effort) so
      // the first capture serves a warm frame instead of paying a full fresh
      // capture. The publisher is idempotent with a TTL reap, and the in-turn
      // ensure in codex-realtime-session remains the backstop.
      if (computerControl && body.dive === true) {
        try { ensurePublisher(); } catch { /* warm cache is optional */ }
      }
      return startRealtimeSession({
        sessionId,
        startAttemptId,
        provider,
        providerHomeKey: sessionCatalogHomeIdentity(provider),
        slug: businessCallMedia ? '' : slug,
        cwd,
        offerSdp: sdp,
        voice,
        permissionMode: businessCallMedia ? 'plan' : permissionMode,
        ponytailMode,
        approvalTurnId: turnId,
        approvalBaseUrl: businessCallMedia ? '' : new URL(req.url).origin,
        computerControl,
        dive: computerControl && body.dive === true,
        obsidian,
        capforge,
        cortexBuilder,
        surface,
        executorModel,
        executorReasoning,
        executorFullModel,
        executorFullReasoning,
        executorBalancedReasoning,
        executorModelOptions,
        voiceExecutorModel: businessCallMedia ? undefined : appSettings?.voiceExecutorModel,
        persona: businessCallMedia ? undefined : voicePersona,
        cortexVoicePrompt,
        workbenchMemory,
        browserWorkspaceOwner,
        executorContinuation: businessCallMedia ? null : executorContinuation,
        speechPrompt: [
          composeRealtimePrompt(voicePersona, cortexVoicePrompt, {
            progressDelivery: realtimeHandoffModeFromEnv() === 'commentary' ? 'native' : 'host',
            capabilityBrief: renderCortexVoiceCapabilityBrief(cortexBuilder ? 'builder' : 'cortex'),
          }),
          workbenchMemory,
        ].filter(Boolean).join('\n\n'),
        relayModel: businessCallMedia ? undefined : relayModel,
        relayReasoning: businessCallMedia ? undefined : relayReasoning,
        resultPlaybackAcknowledgement: relayProvider && body.resultPlaybackAcknowledgement === true,
        initialItems: businessCallMedia
          ? undefined
          : [
            ...realtimeInitialItems(voicePersona, cortexVoicePrompt, {
              progressDelivery: realtimeHandoffModeFromEnv() === 'commentary' ? 'native' : 'host',
              capabilityBrief: renderCortexVoiceCapabilityBrief(cortexBuilder ? 'builder' : 'cortex'),
            }),
            ...(freshDraft ? freshProviderDraftInitialItems(provider) : []),
            ...speechSessionContext,
          ],
        businessCall: businessCallLease ? {
          owner: businessCallLease.owner,
          campaignId: businessCallLease.campaignId,
          attemptId: businessCallLease.attemptId,
          routeId: businessCallLease.routeId,
          callBrief: businessCallLease.callBrief,
          ...(businessCallLease.kind === 'inbound' ? { kind: 'inbound' as const } : {}),
          ...(businessCallLease.inboundPlatform ? { inboundPlatform: businessCallLease.inboundPlatform } : {}),
        } : undefined,
        onBusinessCallCompletionRequested: businessCompletionLease?.kind === 'business'
          ? () => requestAgentOwnedBusinessCallCompletion({
            lease: businessCompletionLease,
            sessionId,
            startAttemptId,
          })
          : undefined,
        onInboundCallCompletionRequested: businessCompletionLease?.kind === 'inbound'
          ? ({ result, transcript }) => requestAgentOwnedInboundCallCompletion({
            lease: businessCompletionLease,
            sessionId,
            startAttemptId,
            result,
            transcript,
          })
          : undefined,
        // An approval mutes the realtime microphone in the renderer, and a
        // failure to restore it is only visible here as "no further
        // user-transcript lines". Mark the boundary so that pattern is
        // readable in the log instead of looking like the user going quiet.
        onApproval: businessCallMedia ? undefined : (approval) => {
          appendInstallLog('voice-realtime', 'voice', `approval-requested session=${sessionId} kind=${approval.kind || '(none)'}`);
          return requestApproval(turnId, approval);
        },
        // A fresh relay or standalone Codex continuation learns its canonical
        // session from the provider init event before tools can request
        // approval, so rebind approval memory and settings at that boundary.
        onExecutorSessionIdentified: !businessCallMedia && (freshDraft || executorContinuation)
          ? ({ sessionId: canonicalSessionId }) => {
            try { persistAdoptedExecutorSettings(canonicalSessionId); } catch { /* provider turn remains authoritative */ }
          }
          : undefined,
        timeline,
      });
    });
    timeline.mark('s6');
    const timelineSummary = timeline.finish('completed');
    if (timelineSummary) publishRealtimeTimeline(started.handle, timelineSummary);
    return NextResponse.json({
      ...started,
      computerBackend,
      ...(started.threadId
        ? { slug: freshDraft && usesNativeRealtimeExecutor(provider) ? codexProjectForCwd(cwd).slug : slug }
        : {}),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    if (businessCallMediaArmed) {
      // The virtual-device route is not a best-effort speaker fallback. If
      // Realtime startup fails after consuming its grant, release that exact
      // one-use route; renderer cleanup remains mute-first.
      releaseBusinessCallRealtimeDeviceMediaForRealtimeStart({ sessionId, startAttemptId });
    }
    timeline.finish(
      startReservation.cancelled ? 'cancelled' : 'failed',
      { reason: typeof error?.code === 'string' ? error.code : 'start-failed' },
    );
    if (!businessCallMedia) unregisterApprovalTurn(turnId, 'deny');
    if (isRealtimeAccessDenied(error)) {
      // Voice discovery only proves that the signed-in CLI can enumerate the
      // feature. The backend independently enforces the account's plan,
      // rollout, allowance, and workspace policy when the call starts.
      return NextResponse.json({
        error: 'Codex Realtime voice access was denied for this ChatGPT account. Check the desktop Voice allowance, rollout/workspace access, and that no other desktop voice chat is active, then try again.',
        code: 'codex-realtime-access-denied',
      }, { status: 403 });
    }
    const errorMessage = error?.message || 'Could not start Codex realtime voice';
    const normalized = String(errorMessage).toLowerCase();
    const code = error?.code
      || (normalized.includes('executor session was not found') ? 'executor_session_missing' : undefined)
      || (normalized.includes('already has an active external turn') ? 'session_busy' : undefined)
      || (normalized.includes('working directory does not match') ? 'executor_cwd_mismatch' : undefined)
      || (normalized.includes('cli update') ? 'cli_update_in_progress' : undefined);
    const status = code === 'business_call_attempt_required'
      ? 403
      : code === 'executor_session_missing' || code === 'executor_cwd_mismatch'
      ? 400
      : error?.status === 409 ? 409 : error?.status === 503 ? 503 : 502;
    logRealtimeVoiceFailure(code || 'start_failed', errorMessage);
    return NextResponse.json({ error: errorMessage, ...(code ? { code } : {}) }, { status });
  } finally {
    speechPreflightLease?.release();
    executorPreflightLease?.release();
    releaseRealtimeSessionStart(startReservation);
  }
}

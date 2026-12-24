import fs from 'fs';
import {
  DEFAULT_COMPUTER_BACKEND,
  effectiveComputerBackend,
  normalizeComputerBackend,
  type ComputerBackend,
} from '@/lib/computer-backend';
import { reportServerError } from '@/lib/observability/server';
import os from 'os';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import { availableBackend } from '@/lib/skyreverse-runtime';
import { clearSkyreverseUnavailable, skyreversePlanAccess } from '@/lib/skydive-reverse-entitlement';
import { NextResponse } from 'next/server';
import { hostControlledTurnSelection, resolveAgentTurnConfig } from '@/lib/agent-models';
import { resolveFastModeTurnConfig } from '@/lib/agent-fast-mode';
import { getAgentContextWindow } from '@/lib/agent-config';
import {
  rebindApprovalTurnSession,
  registerApprovalTurn,
  requestApproval,
  resolveTurnApprovals,
  unregisterApprovalTurn,
} from '@/lib/approval-registry';
import { isStopInterruptError } from '@/lib/interrupt-registry';
import { browserMemoryFromBody, runtimeMemoryForSurface, systemPromptFromBody, withRuntimeMemory } from '@/lib/browser-memory';
import { withSurfaceContext, surfaceContextBlockFor } from '@/lib/surface-context';
import { memoryContextForTurn } from '@/lib/memory';
import { appendClaudeSessionAiTitle, cwdToSlug } from '@/lib/sessions';
import {
  claudeCliLoginRequiredPayload,
  isClaudeManagedApiKeyFailure,
  isClaudeCliLoginRequiredFailure,
} from '@/lib/claude-cli-auth';
import {
  codexCliLoginRequiredPayload,
  isCodexCliLoginRequiredError,
  isCodexManagedApiKeyFailure,
} from '@/lib/codex-cli-auth';
import { providerApiKeyInvalidPayload } from '@/lib/provider-auth';
import {
  antigravityCliLoginRequiredPayload,
  isAntigravityCliLoginRequiredError,
} from '@/lib/antigravity-cli-auth';
import {
  grokCliLoginRequiredPayload,
  isGrokCliLoginRequiredError,
} from '@/lib/grok-cli-auth';
import {
  kimiCliLoginRequiredPayload,
  kimiCliPurchaseRequiredPayload,
  isKimiCliLoginRequiredError,
  isKimiCliPurchaseRequiredError,
} from '@/lib/kimi-cli-auth';
import { lazyInstallCommandSkill } from '@/lib/command-skills';
import { cliUpdateProviderForEngine, isCliUpdateRunningForEngine } from '@/lib/cli-update-manager';
import { builderSystemPromptForCwd, cortexBuilderEnabledForCwd } from '@/lib/cortex-builder-mcp';
import { installedSessionAppMcpAvailable } from '@/lib/appstore/engine/mcp';
import { CAPFORGE_PRODUCT_ID } from '@/lib/appstore';
import { mintCrmMcpTurnCapability, revokeCrmMcpTurnCapability } from '@/lib/comp-crm/mcp';
import { ensureCallAssistantGrantApplied } from '@/lib/call-assistant/grant';
import { localConciergeFeatureFlags } from '@/lib/local-concierge/feature-flags';
import { hasExplicitLocalConciergeCallConsent } from '@/lib/local-concierge/authority';
import { LOCAL_CONCIERGE_PROVIDER_SYSTEM_PROMPT, redactLocalConciergeMcpToken } from '@/lib/local-concierge/mcp';
import {
  mintLocalConciergeMcpTurnCapability,
  rebindLocalConciergeMcpTurnCapability,
  revokeLocalConciergeMcpTurnCapability,
} from '@/lib/local-concierge/mcp-authorization';
import { runControlledTurn } from '@/lib/controlled-turn-runner';
import {
  adoptGitTurnCapture,
  beginGitTurnCapture,
  finalizeGitTurnCapture,
  type GitTurnRecord,
} from '@/lib/git-review';
import { runWithUsageLimitAutoContinue, usageLimitWaitForSession } from '@/lib/usage-limit-continuation';
import { registerLiveTurn } from '@/lib/live-turn-broker';
import { createSessionEventSink, type LiveTurnRef } from '@/lib/session-event-sink';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import { codexProjectForCwd } from '@/lib/engines/codex-project';
import type { ApprovalCallbackOptions, ApprovalRequest, PermissionMode } from '@/lib/engines/types';
import type { ResponseStyleSessionOverride } from '@/lib/response-style/types';
import { isPermissionMode } from '@/lib/permission-mode';
import {
  DEFAULT_PONYTAIL_MODE,
  isPonytailMode,
  ponytailSupportedForProvider,
  ponytailSystemPrompt,
  type PonytailMode,
} from '@/lib/ponytail';
import { handleGoalAwareTurn } from '@/lib/goal-loop';
import { resolvePerspectiveForTurn } from '@/lib/perspectives/resolve';
import { claudePerspectiveForTurn } from '@/lib/engines/claude-turn-guidance';
import { resolveResponseStyleForTurn } from '@/lib/response-style/resolve';
import { parseGoalCommand } from '@/lib/goals';
import { openmontageSystemPromptHint } from '@/lib/openmontage-installer';
import { ensureOpenbotSessionWorkspace, openbotBotIdForCwd, openbotWorkspaceSystemPromptHint } from '@/lib/openbot-workspace';
import { DEFAULT_LOCAL_SESSION_CWD } from '@/lib/paths';
import { adoptScopedSessionSettings, setScopedSessionSettings, setSessionSettings } from '@/lib/session-settings';
import { bestEffortRefreshSessionCatalogAfterMutation, sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { renameCodexSession } from '@/lib/engines/codex';
import { startCodexThreadTitleJob } from '@/lib/engines/codex-thread-title';
import { startClaudeSessionTitleJob } from '@/lib/engines/claude-session-title';
import type { SessionTitleJob } from '@/lib/session-title-generation';
import { trackSessionTitleJob } from '@/lib/session-title-pending';
import { hasQueuedSessionRename, queuedSessionRenameEvent, settleQueuedSessionRename } from '@/lib/session-rename-queue';
import { sessionResponseCache, sessionResponseIdentity } from '@/lib/session-transcripts/response-cache';
import { authorizeSessionForkFirstSend, compileAuthorizedSessionForkBootstrap, sessionForkFirstSendRequestDigest, SessionForkFirstSendAuthorityError, type SessionForkFirstSendAuthority } from '@/lib/session-fork/first-send';
import { claimSessionForkFirstSend } from '@/lib/session-fork/dispatch';
import { adoptDurableSessionForkTarget } from '@/lib/session-fork/target-store';
import type { SessionForkDispatchLease } from '@/lib/session-fork/dispatch';
import { SESSION_FORK_BOOTSTRAP_SYSTEM_PROMPT } from '@/lib/session-fork/context';
import { chromeDevToolsMcpRuntimeStatus } from '@/lib/chrome-devtools-mcp';
import { adoptAppSessionDraft } from '@/lib/appstore/session-binding';
import { chromeDevToolsTargetSystemPrompt, normalizeChromeDevToolsTarget, type ChromeDevToolsTarget } from '@/lib/chrome-devtools-target';
import { loadSettings } from '@/lib/settings';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';
import { cortexSkillContextForSurface, cortexSkillInlineForMessage, type CortexContextBackend } from '@/lib/cortex-skills/registry';
import { metaTurnUsesMuseCode } from '@/lib/engines/meta';
import { registerActiveTurn, unregisterActiveTurn } from '@/lib/turn-control-registry';
import { normalizeTurnModel } from '@/lib/turn-model';
import { adoptNotificationDraft, publishSessionCompletion, type SessionNotificationActivation } from '@/lib/session-completion-feed';
import { sessionNotificationsEnabled } from '@/lib/session-notification-policy';
import { sessionNotificationBody, sessionNotificationTitle } from '@/lib/session-notification-presentation';
import { voiceInterruptionPrompt, voiceSystemPrompt } from '@/lib/voice/system-prompt';
import { applyVoiceModelPolicy } from '@/lib/voice/routing';
import { hasInternalBrowserActionIntent } from '@/lib/internal-browser-intent';
import { workspaceSystemPrompt } from '@/lib/workspace-system-prompt';
import { installedAppAuthoringSystemPrompt } from '@/lib/installed-apps/authoring-guidance';
import { REA_APP_ID, reaSupportedForProvider } from '@/lib/rea';
import { currentAppMcpFailure } from '@/lib/appstore/mcp-diagnostics';
import { reaInstalled } from '@/lib/rea-server';
import {
  isVoiceNarrationVerbosity,
  normalizeVoiceLanguage,
  normalizeVoiceNarrationVerbosity,
} from '@/lib/voice/types';
import { mintIosSimulatorTurnCapability, revokeIosSimulatorTurnCapability } from '@/lib/ios-simulator/capability';
import { mintAndroidEmulatorTurnCapability, revokeAndroidEmulatorTurnCapability } from '@/lib/android-emulator/capability';
import { folderAccessFailure, folderAccessSendBlock } from '@/lib/folder-access/errors';
import { recordDebugFailure } from '@/lib/session-debug/store';
import { ensureSharedCuaDriverProvisioned } from '@/lib/cua-driver/provision';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Cap per-file size so a stray large upload can't fill the disk (matches /api/uploads).
const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

// Strip directory components and shell-confusing characters from an upload name.
function safeName(name: string): string {
  const base = path.basename(name).replace(/[^\w.\-]+/g, '_');
  return base.slice(0, 120) || 'file';
}

/**
 * Start a brand-new local CLI session. Unlike the per-session route's POST
 * (which passes --resume), this runs the CLI with no session id, so it mints a
 * fresh one and writes a new transcript. The first message is required because a
 * session has no on-disk file until the CLI persists its first turn.
 *
 * Accepts JSON (text only) or multipart/form-data (with composer attachments).
 * Attachments are staged inside the new session's cwd so the CLI can read them
 * without an interactive permission prompt, then named in the prompt.
 */
function boundedBrowserWorkspaceOwner(value: unknown): string {
  if (typeof value !== 'string') return '';
  const owner = value.trim();
  return owner.length > 0 && owner.length <= 512 && /^(?:session|conversation):[^\s\x00-\x1f\x7f]+$/.test(owner)
    ? owner
    : '';
}

export async function POST(req: Request) {
  const nativeAutomation = req.headers.get('x-cortex-native-automation') === '1';
  const notifySession = sessionNotificationsEnabled(req);
  const queryProvider = normalizeEngineKind(new URL(req.url).searchParams.get('provider'));
  if (queryProvider === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta chats must be started from Cortex.' },
      { status: 403 },
    );
  }

  let message = '';
  let rawDir: string | undefined;
  let requestedPermissionMode: PermissionMode | null = null;
  let ponytailMode: PonytailMode = DEFAULT_PONYTAIL_MODE;
  let provider: string | null = null;
  let chat = false;
  let files: File[] = [];
  let browserMemory = '';
  let browserWorkspaceOwner = '';
  let systemPrompt = '';
  let modelInput: unknown;
  let reasoningInput: unknown;
  let computerControl = false;
  let computerBackend: ComputerBackend = DEFAULT_COMPUTER_BACKEND;
  let obsidian = false;
  let rea = false;
  let capforge = false;
  let cortexBuilder = false;
  let chromeDevToolsTarget: ChromeDevToolsTarget = 'isolated';
  let voiceTurn = false;
  let voiceSpoken = true;
  let voiceLanguage = 'auto';
  let voiceNarration = normalizeVoiceNarrationVerbosity(undefined);
  let voiceInterruptedHeardPrefix = '';
  let surface: string | undefined;
  let responseStyleOverride: ResponseStyleSessionOverride = 'inherit';
  let forkCapability = '';
  let forkRequestId = '';
  let forkAuthority: SessionForkFirstSendAuthority | null = null;
  let forkBootstrapText = '';
  let sessionOrigin: 'create' | 'continue' = 'create';

  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return NextResponse.json({ error: 'Expected multipart form data' }, { status: 400 });
    }
    message = ((form.get('message') as string | null) ?? '').trim();
    rawDir = ((form.get('cwd') as string | null) ?? '').trim() || undefined;
    sessionOrigin = form.get('sessionOrigin') === 'continue' ? 'continue' : 'create';
    provider = (form.get('provider') as string | null) || new URL(req.url).searchParams.get('provider');
    chat = form.get('chat') === 'true';
    files = form.getAll('files').filter((f): f is File => f instanceof File);
    browserMemory = browserMemoryFromBody(form.get('browserMemory'));
    browserWorkspaceOwner = boundedBrowserWorkspaceOwner(form.get('browserWorkspaceOwner'));
    systemPrompt = systemPromptFromBody(form.get('systemPrompt'));
    modelInput = form.get('model');
    reasoningInput = form.get('reasoning');
    const multipartPermissionMode = form.get('permissionMode');
    if (isPermissionMode(multipartPermissionMode)) requestedPermissionMode = multipartPermissionMode;
    const multipartPonytailMode = form.get('ponytailMode');
    if (multipartPonytailMode !== null && !isPonytailMode(multipartPonytailMode)) {
      return NextResponse.json({ error: 'ponytailMode must be off, lite, full, or ultra' }, { status: 400 });
    }
    if (isPonytailMode(multipartPonytailMode)) ponytailMode = multipartPonytailMode;
    computerControl = form.get('computerControl') === 'true';
    computerBackend = normalizeComputerBackend(form.get('computerBackend'));
    if (computerBackend === 'skydive-reverse') {
      const access = skyreversePlanAccess();
      if (access.eligible !== true) {
        return NextResponse.json({ error: 'Your ChatGPT plan cannot use Skyreverse', code: 'skyreverse_plan', plan: access.plan }, { status: 403 });
      }
      clearSkyreverseUnavailable();
    }
    surface = ((form.get('surface') as string | null) ?? '').trim() || undefined;
    obsidian = form.get('obsidian') === 'true';
    rea = form.get('rea') === 'true';
    capforge = form.get('capforge') === 'true';
    cortexBuilder = form.get('cortexBuilder') === 'true';
    const multipartChromeDevToolsTarget = form.get('chromeDevToolsTarget');
    if (multipartChromeDevToolsTarget !== null && multipartChromeDevToolsTarget !== 'isolated' && multipartChromeDevToolsTarget !== 'cortex') {
      return NextResponse.json({ error: 'chromeDevToolsTarget must be isolated or cortex' }, { status: 400 });
    }
    chromeDevToolsTarget = normalizeChromeDevToolsTarget(multipartChromeDevToolsTarget);
    voiceTurn = form.get('voice') === 'true';
    voiceSpoken = form.get('voiceSpoken') !== 'false';
    voiceLanguage = normalizeVoiceLanguage(form.get('voiceLanguage'));
    voiceInterruptedHeardPrefix = ((form.get('voiceInterruptedHeardPrefix') as string | null) ?? '').trim();
    const requestedResponseStyleOverride = form.get('responseStyleOverride');
    if (requestedResponseStyleOverride !== null) {
      if (requestedResponseStyleOverride !== 'inherit' && requestedResponseStyleOverride !== 'normal' && requestedResponseStyleOverride !== 'off') {
        return NextResponse.json({ error: 'responseStyleOverride must be inherit, normal, or off' }, { status: 400 });
      }
      responseStyleOverride = requestedResponseStyleOverride;
    }
    const narration = form.get('voiceNarration');
    if (narration !== null && !isVoiceNarrationVerbosity(narration)) {
      return NextResponse.json({ error: 'voiceNarration must be off, minimal, normal, or detailed' }, { status: 400 });
    }
    voiceNarration = normalizeVoiceNarrationVerbosity(narration);
    forkCapability = ((form.get('forkCapability') as string | null) ?? '').trim();
    forkRequestId = ((form.get('forkRequestId') as string | null) ?? '').trim();
  } else {
    const body = await req.json().catch(() => ({}));
    message = (body.message as string | undefined)?.trim() ?? '';
    rawDir = (body.cwd as string | undefined)?.trim();
    sessionOrigin = body.sessionOrigin === 'continue' ? 'continue' : 'create';
    provider = (body.provider as string | undefined) || new URL(req.url).searchParams.get('provider');
    chat = body.chat === true;
    browserMemory = browserMemoryFromBody(body.browserMemory);
    browserWorkspaceOwner = boundedBrowserWorkspaceOwner(body.browserWorkspaceOwner);
    systemPrompt = systemPromptFromBody(body.systemPrompt);
    modelInput = body.model;
    reasoningInput = body.reasoning;
    if (isPermissionMode(body.permissionMode)) {
      requestedPermissionMode = body.permissionMode;
    }
    if (body.ponytailMode !== undefined && !isPonytailMode(body.ponytailMode)) {
      return NextResponse.json({ error: 'ponytailMode must be off, lite, full, or ultra' }, { status: 400 });
    }
    if (isPonytailMode(body.ponytailMode)) ponytailMode = body.ponytailMode;
    computerControl = body.computerControl === true;
    computerBackend = normalizeComputerBackend(body.computerBackend);
    if (computerBackend === 'skydive-reverse') {
      const access = skyreversePlanAccess();
      if (access.eligible !== true) {
        return NextResponse.json({ error: 'Your ChatGPT plan cannot use Skyreverse', code: 'skyreverse_plan', plan: access.plan }, { status: 403 });
      }
      clearSkyreverseUnavailable();
    }
    surface = typeof body.surface === 'string' ? body.surface.trim() || undefined : undefined;
    obsidian = body.obsidian === true;
    rea = body.rea === true;
    capforge = body.capforge === true;
    cortexBuilder = body.cortexBuilder === true;
    if (body.chromeDevToolsTarget !== undefined && body.chromeDevToolsTarget !== 'isolated' && body.chromeDevToolsTarget !== 'cortex') {
      return NextResponse.json({ error: 'chromeDevToolsTarget must be isolated or cortex' }, { status: 400 });
    }
    chromeDevToolsTarget = normalizeChromeDevToolsTarget(body.chromeDevToolsTarget);
    voiceTurn = body.voice === true;
    voiceSpoken = body.voiceSpoken !== false;
    voiceLanguage = normalizeVoiceLanguage(body.voiceLanguage);
    voiceInterruptedHeardPrefix = typeof body.voiceInterruptedHeardPrefix === 'string' ? body.voiceInterruptedHeardPrefix.trim() : '';
    if (body.responseStyleOverride !== undefined) {
      if (body.responseStyleOverride !== 'inherit' && body.responseStyleOverride !== 'normal' && body.responseStyleOverride !== 'off') {
        return NextResponse.json({ error: 'responseStyleOverride must be inherit, normal, or off' }, { status: 400 });
      }
      responseStyleOverride = body.responseStyleOverride;
    }
    if (body.voiceNarration !== undefined && !isVoiceNarrationVerbosity(body.voiceNarration)) {
      return NextResponse.json({ error: 'voiceNarration must be off, minimal, normal, or detailed' }, { status: 400 });
    }
    voiceNarration = normalizeVoiceNarrationVerbosity(body.voiceNarration);
    forkCapability = typeof body.forkCapability === 'string' ? body.forkCapability.trim() : '';
    forkRequestId = typeof body.forkRequestId === 'string' ? body.forkRequestId.trim() : '';
  }

  const settings = loadSettings();
  const providerKind = normalizeEngineKind(provider) || settings.defaultProvider;
  if (ponytailMode !== 'off' && !ponytailSupportedForProvider(providerKind)) {
    return NextResponse.json({ error: 'Ponytail is not supported for Kimi sessions yet' }, { status: 400 });
  }
  if (providerKind === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta chats must be started from Cortex.' },
      { status: 403 },
    );
  }
  const cliUpdateProvider = cliUpdateProviderForEngine(providerKind);
  if (cliUpdateProvider && isCliUpdateRunningForEngine(providerKind)) {
    return NextResponse.json(
      { error: `A ${cliUpdateProvider} CLI update is in progress. Wait for it to finish before starting a turn.` },
      { status: 409 },
    );
  }
  lazyInstallCommandSkill(providerKind, message);
  const requestedSelection = { model: modelInput, reasoning: reasoningInput };
  const selection = providerKind === 'meta' && nativeAutomation
    ? requestedSelection
    : hostControlledTurnSelection(providerKind, requestedSelection, settings);
  let { model, reasoning, catalog } = await resolveAgentTurnConfig(providerKind, selection.model, selection.reasoning, { cortexChat: true });
  // Voice turns follow the app-wide voice model policy: the low-latency voice
  // model, or the chat's own selection when the user chose it. See
  // applyVoiceModelPolicy for the browser-intent and ChatGPT Web rules.
  if (voiceTurn) {
    ({ model, reasoning } = applyVoiceModelPolicy({
      provider: providerKind,
      models: catalog.models,
      model,
      reasoning,
      policy: settings.voiceExecutorModel,
      browserIntent: hasInternalBrowserActionIntent(message, { spoken: true }),
    }));
  }
  const fastMode = resolveFastModeTurnConfig({
    provider: providerKind,
    model,
    enabled: settings.agentFastModeByProvider[providerKind],
    models: catalog.models,
  });
  const codexChat = providerKind === 'codex' && chat;

  if (!message && !files.length) {
    return NextResponse.json({ error: 'A first message is required' }, { status: 400 });
  }

  // No directory field in the UI: default to an app-managed folder and create it
  // on demand. An explicit cwd (only via direct API calls) is still honored.
  const usingDefault = !rawDir;
  const defaultDir = codexChat
    ? path.join(os.homedir(), 'Documents', 'Codex', localDateSlug(), titleSlug(message || 'chat'))
    : DEFAULT_LOCAL_SESSION_CWD;
  const cwd = path.resolve(
    rawDir
      ? rawDir.replace(/^~(?=$|\/)/, os.homedir())
      : defaultDir,
  );
  if (!!forkCapability !== !!forkRequestId) {
    return NextResponse.json({ error: 'forkCapability and forkRequestId must be supplied together.', code: 'fork_request_invalid' }, { status: 400 });
  }
  if (forkCapability) {
    try {
      forkAuthority = authorizeSessionForkFirstSend({ capability: forkCapability, forkRequestId, provider: providerKind, cwd });
    } catch (error) {
      if (error instanceof SessionForkFirstSendAuthorityError) {
        const status = error.code === 'request_invalid' ? 400 : error.code === 'draft_unavailable' ? 422 : 403;
        return NextResponse.json({ error: error.message, code: `fork_${error.code}` }, { status });
      }
      return NextResponse.json({ error: 'The fork first-send authority could not be verified.', code: 'fork_authority_unavailable' }, { status: 503 });
    }
    try {
      forkBootstrapText = compileAuthorizedSessionForkBootstrap({
        authority: forkAuthority,
        targetInputTokens: getAgentContextWindow(providerKind, model, catalog.models),
        reservedTokens: Math.ceil(Buffer.byteLength(message, 'utf8') / 4) + 8_192,
      }).text;
    } catch (error) {
      return NextResponse.json({
        error: error instanceof Error ? error.message : 'The fork history could not be compiled.',
        code: 'fork_context_unavailable',
      }, { status: 422 });
    }
  }

  // "Ask about this bot" hands over a cwd it has not created — waiting on a
  // separate prep call before it dared open the draft was the actual source of
  // the delay users saw clicking it, not anything about the draft itself. An
  // openbot-session cwd is exactly as auto-creatable as the app-managed
  // default: both are directories this app owns the meaning of, never ones a
  // person chose by hand, so ensuring it here rather than before the draft
  // opens costs this route nothing (it already stats the directory next) and
  // removes a whole network round trip from what the user actually waits on.
  const openbotBotId = usingDefault ? null : openbotBotIdForCwd(cwd);
  if (usingDefault) {
    try {
      fs.mkdirSync(cwd, { recursive: true });
    } catch {
      // fall through; the stat check below reports a usable error
    }
  } else if (openbotBotId) {
    try {
      ensureOpenbotSessionWorkspace(openbotBotId);
    } catch {
      // fall through; the stat check below reports a usable error
    }
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(cwd);
  } catch {
    return NextResponse.json({ error: `Directory does not exist: ${cwd}` }, { status: 400 });
  }
  if (!stat.isDirectory()) {
    return NextResponse.json({ error: `Not a directory: ${cwd}` }, { status: 400 });
  }
  // A folder in Desktop/Documents/Downloads/iCloud stats fine but its contents
  // need this app's own macOS grant (another app's grant does not count).
  // Checking here may show the macOS prompt and waits for the answer, instead
  // of letting the CLI fail later with a bare "Operation not permitted".
  const folderAccessBlock = await folderAccessSendBlock(cwd);
  if (folderAccessBlock) return NextResponse.json(folderAccessBlock, { status: 403 });

  // The Builder checkout has a single safe publishing path. Sessions rooted
  // there receive its MCP and guardrails automatically; other directories keep
  // the explicit per-session choice from the composer.
  cortexBuilder = cortexBuilderEnabledForCwd(cwd, cortexBuilder);
  rea = rea && reaInstalled() && reaSupportedForProvider(providerKind) && !voiceTurn && !cortexBuilder && surface !== 'chat-hud';
  capforge = capforge && installedSessionAppMcpAvailable(CAPFORGE_PRODUCT_ID, providerKind);

  // A session rooted inside the installed OpenMontage checkout gets a hint to
  // read its onboarding guide, routed through the same native system-prompt
  // channel as everything else in `systemPrompt`.
  const openmontageHint = openmontageSystemPromptHint(cwd);
  if (openmontageHint) {
    systemPrompt = [systemPrompt, openmontageHint].filter(Boolean).join('\n\n');
  }

  // A session rooted in a bot's own OpenBot session folder (created by "Ask
  // about this bot") gets a reminder to use the openbot_* tools rather than
  // Cortex's own browser tools — on every turn, because it is keyed off the
  // cwd rather than off the first message. This is what actually fixes a model
  // reaching for Cortex's internal browser when asked to open a page "for the
  // bot": the composer text alone only ever covered turn one.
  const openbotHint = openbotWorkspaceSystemPromptHint(cwd);
  if (openbotHint) {
    systemPrompt = [systemPrompt, openbotHint].filter(Boolean).join('\n\n');
  }
  if (voiceTurn) {
    systemPrompt = [
      systemPrompt,
      voiceSystemPrompt(voiceLanguage, { spoken: voiceSpoken }),
      voiceInterruptionPrompt(voiceInterruptedHeardPrefix),
    ].filter(Boolean).join('\n\n');
  }
  const capabilityOrigin = new URL(req.url).origin;
  const capabilitySurface = cortexBuilder ? 'builder' : 'cortex';
  // Muse subscription turns have a smaller tool surface (guide-only
  // cortex_context, MCP management, optional Computer Control), so guidance
  // that names absent tools must be omitted for them.
  const contextBackend: CortexContextBackend = providerKind === 'meta' && metaTurnUsesMuseCode() ? 'muse-subscription' : 'default';
  const museSubscriptionTurn = contextBackend === 'muse-subscription';
  if (chromeDevToolsMcpRuntimeStatus().installed && !museSubscriptionTurn) {
    systemPrompt = [systemPrompt, chromeDevToolsTargetSystemPrompt(chromeDevToolsTarget)].filter(Boolean).join('\n\n');
  }
  // This is deliberately absent from Builder and voice turns. A Concierge
  // capability is attached only to an ordinary durable provider turn; neither
  // a product-scoped Builder session nor any speech path inherits it.
  // An installed Call Assistant grants the non-dialing Concierge flags.
  ensureCallAssistantGrantApplied();
  const conciergeMcpEnabled = localConciergeFeatureFlags().mcp && !cortexBuilder && !voiceTurn && !museSubscriptionTurn;
  // Message-dependent guidance would change Claude's system prompt and drop its prompt cache.
  const claudeTurn = providerKind === 'claude';
  const turnGuidance = claudeTurn
    ? [
        installedAppAuthoringSystemPrompt(message),
        cortexSkillInlineForMessage(message, capabilityOrigin, capabilitySurface, contextBackend),
      ].filter(Boolean).join('\n\n')
    : '';
  systemPrompt = [
    systemPrompt,
    forkAuthority ? SESSION_FORK_BOOTSTRAP_SYSTEM_PROMPT : '',
    ponytailSystemPrompt(ponytailMode),
    workspaceSystemPrompt(cwd),
    claudeTurn ? '' : installedAppAuthoringSystemPrompt(message),
    cortexBuilder ? builderSystemPromptForCwd(cwd) : '',
    conciergeMcpEnabled ? LOCAL_CONCIERGE_PROVIDER_SYSTEM_PROMPT : '',
    cortexSkillContextForSurface(providerKind, capabilityOrigin, capabilitySurface, contextBackend),
    // A leading `/name` or explicit Sites Hosting invocation is known here, so
    // it ships with the turn instead of costing the model a discovery round
    // trip to fetch what Cortex could just hand it.
    claudeTurn ? '' : cortexSkillInlineForMessage(message, capabilityOrigin, capabilitySurface, contextBackend),
  ].filter(Boolean).join('\n\n');

  // Cortex-managed `/goal <condition>` turns run the condition itself as the
  // prompt. Claude Code has a native `/goal` command, so preserve the slash
  // command for Claude and let the CLI own the loop.
  const goalCommand = parseGoalCommand(message);
  const basePrompt = providerKind !== 'claude' && goalCommand?.kind === 'set' ? goalCommand.condition : message;

  // Stage attachments inside the session cwd and name them in the prompt so the
  // CLI reads them (reads inside cwd are allowed without a permission prompt).
  let prompt = basePrompt;
  const forkAttachments: Array<{ name: string; bytes: number; digest: string }> = [];
  if (files.length) {
    const uploadsDir = path.join(cwd, '.uploads');
    try {
      fs.mkdirSync(uploadsDir, { recursive: true });
      const paths: string[] = [];
      for (const file of files) {
        if (file.size > MAX_BYTES) {
          return NextResponse.json(
            { error: `${file.name} exceeds the ${MAX_BYTES / (1024 * 1024)} MB limit` },
            { status: 413 },
          );
        }
        const dest = path.join(uploadsDir, `${randomUUID()}-${safeName(file.name)}`);
        const bytes = Buffer.from(await file.arrayBuffer());
        fs.writeFileSync(dest, bytes);
        forkAttachments.push({ name: safeName(file.name), bytes: bytes.byteLength, digest: createHash('sha256').update(bytes).digest('hex') });
        paths.push(dest);
      }
      prompt = `${basePrompt ? basePrompt + '\n\n' : ''}Attached files:\n${paths
        .map((p) => `- ${p}`)
        .join('\n')}`;
    } catch (e: any) {
      return NextResponse.json({ error: e.message || 'Could not save upload' }, { status: 500 });
    }
  }

  // Automated dispatchers (the Crucix bridge) may pin their own mode so a
  // subscription's autonomy is a property of that subscription rather than of
  // the user's global composer setting.
  //
  // Voice turns run at the session's configured mode, same as typed turns.
  // Downgrading them to 'default' put codex in a workspace-write sandbox with no
  // network access, so the model could not reach this app's own localhost APIs
  // (notably the internal browser) and voice was strictly less capable than
  // text. Misheard-speech risk is covered by the destructive command guard in
  // lib/voice/approval.ts, which still forces an on-screen review for
  // rm/delete/force-push style operations.
  const permissionMode = requestedPermissionMode ?? loadSettings().permissionMode;
  // A brand-new session has no slug yet, but memory is scoped by directory and
  // its provisional identity must match the provider's durable catalog/page
  // identity. Codex groups Documents/Codex child chats into one project.
  const provisionalSlug = providerKind === 'codex' ? codexProjectForCwd(cwd).slug : cwdToSlug(cwd);
  const longTermMemory = memoryContextForTurn({ projectSlug: provisionalSlug, query: prompt });
  const runtimeMemory = runtimeMemoryForSurface([browserMemory, longTermMemory, forkBootstrapText].filter(Boolean).join('\n\n'), surface);
  // Host-authored surface context (e.g. "this is the Chat HUD") is trusted and
  // must be ordered ahead of the untrusted runtime-memory block below it.
  const finalPrompt = withSurfaceContext(withRuntimeMemory(prompt, runtimeMemory), surfaceContextBlockFor(surface));
  // Stream the turn as NDJSON, matching /api/session/[slug]/[sessionId] — needed
  // so Default/Plan permission mode can show approval prompts (including the
  // ExitPlanMode plan review card) on a session's very first message, not just
  // from the second message onward once a slug/sessionId exist.
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let streamClosed = false;
      const liveTurnRef: LiveTurnRef = { current: null };
      let conciergeToken: string | null = null;
      const notificationTarget: { current: SessionNotificationActivation | null } = { current: null };
      let notificationTurnScope = '';
      let notificationReply = '';
      const notificationDraftId = crypto.randomUUID();
      const sendRaw = createSessionEventSink({
        controller,
        encoder,
        liveTurn: liveTurnRef,
        notification: notifySession ? {
          provider: providerKind,
          label: () => notificationTarget.current?.type === 'durable'
            ? sessionNotificationTitle({ ...notificationTarget.current, fallbackMessage: message })
            : sessionNotificationTitle({ provider: providerKind, slug: provisionalSlug, sessionId: notificationDraftId, fallbackMessage: message }),
          activation: () => notificationTarget.current ?? { type: 'draft', provider: providerKind, draftId: notificationDraftId },
          turnScope: () => notificationTurnScope,
        } : undefined,
      });
      const send = (event: unknown) => {
        if (event && typeof event === 'object' && !Array.isArray(event)) {
          const done = event as { type?: unknown; reply?: unknown };
          if (done.type === 'done' && typeof done.reply === 'string') notificationReply = done.reply;
        }
        sendRaw(redactLocalConciergeMcpToken(event, conciergeToken));
      };
      const closeStream = () => {
        if (streamClosed) return;
        streamClosed = true;
        try {
          controller.close();
        } catch {
          // The client may have already disconnected.
        }
      };
      // This synchronous second check closes the race with a just-started
      // updater after the request-level check above. There is no await between
      // it and registerActiveTurn, so either the turn or update lock wins.
      if (cliUpdateProvider && isCliUpdateRunningForEngine(providerKind)) {
        send({ type: 'error', error: `A ${cliUpdateProvider} CLI update is in progress. Wait for it to finish before starting a turn.` });
        closeStream();
        return;
      }
      const turnId = crypto.randomUUID();
      const appMcpTurnStartedAt = Date.now();
      notificationTurnScope = turnId;
      notificationTarget.current = { type: 'draft', provider: providerKind, draftId: notificationDraftId };
      const gitTurnCapture: { current: GitTurnRecord | null } = { current: null };
      if (responseStyleOverride !== 'inherit') {
        // The active-turn registry adopts this stable draft id as soon as the
        // provider reports its canonical id, including after a stopped/error
        // first turn that already created a provider session.
        setSessionSettings(turnId, { responseStyleOverride });
      }
      // Every typed turn is observable through the bounded process-memory
      // broker. This remains publish-then-enqueue observability only; the
      // owner response, provider process, and disconnect semantics are unchanged.
      liveTurnRef.current = registerLiveTurn({ turnId, provider: providerKind });
      liveTurnRef.current.publish({ type: 'user_message', text: prompt, timestamp: new Date().toISOString() });
      let liveTurnTerminal: 'done' | 'stopped' | 'error' = 'done';
      const completionIdentity: { current: { slug: string; sessionId: string } | null } = { current: null };
      const approvalBaseUrl = new URL(req.url).origin;
      let crmCapability: ReturnType<typeof mintCrmMcpTurnCapability> | null = null;
      let conciergeCapability: ReturnType<typeof mintLocalConciergeMcpTurnCapability> | null = null;
      // No session id exists yet; the turn id doubles as the "remember for this
      // session" scope key for the approval registry until a real one lands.
      const forkDraftSettingsIdentity = forkAuthority ? {
        provider: providerKind,
        providerHomeKey: sessionCatalogHomeIdentity(providerKind),
        sessionId: turnId,
      } as const : null;
      if (forkDraftSettingsIdentity) {
        setScopedSessionSettings(forkDraftSettingsIdentity, {
          permissionMode,
          ponytailMode,
          computerControl,
          computerBackend,
          obsidian,
          rea,
          capforge,
          cortexBuilder,
          chromeDevToolsTarget,
          responseStyleOverride,
          ...(voiceTurn ? { voiceNarration } : {}),
        });
      }
      registerApprovalTurn({
        turnId,
        sessionId: turnId,
        browserWorkspaceOwner: browserWorkspaceOwner.startsWith(`conversation:draft:${providerKind}:`)
          ? browserWorkspaceOwner
          : `session:${providerKind}:${turnId}`,
        ...(forkDraftSettingsIdentity ? { settingsIdentity: forkDraftSettingsIdentity } : {}),
        send,
        permissionMode,
        handoffWindow: () => surface === 'cortex-window' && !voiceTurn && !cortexBuilder && !streamClosed,
      });
      const onAbort = () => {
        streamClosed = true;
      };
      req.signal.addEventListener('abort', onAbort, { once: true });

      const turnControl = registerActiveTurn({
        turnId,
        provider: providerKind,
        slug: provisionalSlug,
        initiation: nativeAutomation ? 'system' : 'user',
        label: path.basename(cwd),
        onEvent: send,
        onSteerAccepted: () => resolveTurnApprovals(turnId, 'deny'),
        onStopRequested: () => resolveTurnApprovals(turnId, 'deny'),
      });
      // Publish the turn id so the client can stop or steer this first turn even
      // before the provider has persisted a real session id.
      // `slug`/`cwd` let the renderer place the new session's sidebar row in
      // its project immediately, before the provider has minted an id.
      // `titlePending` says whether a generated title is coming, so the row and
      // header keep their title skeleton instead of showing the raw message.
      // The Codex and Claude desktop apps name a new chat from its first
      // message; Cortex's headless turns get no name otherwise. Forks keep
      // their parent-based title.
      const titleStarter = forkAuthority || !message.trim() ? undefined : NEW_SESSION_TITLE_JOBS[providerKind];
      const generatesTitle = !!titleStarter;
      send({ type: 'turn', turnId, notificationId: notificationDraftId, slug: provisionalSlug, cwd, titlePending: generatesTitle });

      const onApproval = (approval: ApprovalRequest, options?: ApprovalCallbackOptions) => requestApproval(turnId, approval, options);
      const engine = getEngine(provider);
      // The first call has no session yet, so the engine mints one. A /goal
      // loop can call runTurn again for auto-continuation turns — those must
      // resume the session the first call just created, not start another
      // fresh one (which would silently drop all prior conversation context).
      let lastSessionId: string | undefined;
      // The provider can persist a resumable session long before the turn
      // ends. When that turn then fails or is stopped, the terminal event must
      // still carry this identity so the renderer can adopt the real session
      // instead of stranding it behind a draft that never appears as done.
      let resumableSessionId: string | undefined;
      // A resumable chat can open (or be stopped) before the first turn
      // completes. Persist the selected driver before announcing that id.
      // A later settings PATCH must win over the original draft on completion.
      const initializedSessions = new Set<string>();
      const persistInitialSettings = (sessionId: string) => {
        if (initializedSessions.has(sessionId)) return;
        const initialSettings = {
          permissionMode,
          ponytailMode,
          ...(computerControl ? { computerControl: true } : {}),
          ...(computerBackend !== DEFAULT_COMPUTER_BACKEND ? { computerBackend } : {}),
          ...(obsidian ? { obsidian: true } : {}),
          ...(rea ? { rea: true } : {}),
          ...(capforge ? { capforge: true } : {}),
          ...(cortexBuilder ? { cortexBuilder: true } : {}),
          ...(chromeDevToolsTarget !== 'isolated' ? { chromeDevToolsTarget } : {}),
          ...(voiceTurn ? {
            voiceNarration,
          } : {}),
        };
        if (providerKind === 'codex' && computerBackend === 'skydive-reverse') {
          setScopedSessionSettings({
            provider: providerKind, providerHomeKey: sessionCatalogHomeIdentity(providerKind), sessionId,
          }, initialSettings);
        } else {
          setSessionSettings(sessionId, initialSettings);
        }
        initializedSessions.add(sessionId);
      };
      let providerTurnAttempted = false;
      let forkDispatchClaimed = false;
      let forkLease: SessionForkDispatchLease | null = null;
      const runTurn = async (nextPrompt: string) => {
        if (!providerTurnAttempted) {
          try {
            gitTurnCapture.current = beginGitTurnCapture({
              cwd,
              slug: provisionalSlug,
              sessionId: `draft:${turnId}`,
              turnId,
              provider: providerKind,
              providerHomeKey: sessionCatalogHomeIdentity(providerKind),
              prompt: message,
            });
          } catch {
            // Git review is supplementary. Capture failure must not block a turn.
          }
        }
        providerTurnAttempted = true;
        const engineResult = await runControlledTurn({
          control: turnControl,
          initialPrompt: nextPrompt,
          getSessionId: () => lastSessionId,
          setSessionId: (nextSessionId) => { lastSessionId = nextSessionId; },
          run: ({ prompt: controlledPrompt, sessionId: controlledSessionId, signal, control }) => {
            if (forkAuthority && !controlledSessionId && !forkDispatchClaimed) {
              const requestDigest = sessionForkFirstSendRequestDigest({
                authority: forkAuthority,
                message: controlledPrompt,
                attachments: forkAttachments,
                execution: {
                  model,
                  reasoning,
                  permissionMode,
                  computerControl,
                  obsidian,
                  rea,
                  capforge,
                  cortexBuilder,
                  chromeDevToolsTarget,
                  ponytailMode,
                  fastMode,
                },
              });
              const claim = claimSessionForkFirstSend({ capability: forkCapability, currentRequestDigest: requestDigest });
              if (claim.kind !== 'claimed') {
                throw Object.assign(new Error('The fork first-send dispatch is already unresolved.'), { code: 'fork_dispatch_in_progress' });
              }
              forkDispatchClaimed = true;
              forkLease = claim.lease;
            }
            // A first local turn starts as draft:<turnId>. The MCP transport
            // grant must never let a campaign persist against that placeholder:
            // move it only when the engine reports its canonical session id.
            // If adoption cannot be proved, revoke the transport grant rather
            // than leaving an incorrectly-bound tool available.
            const adoptConciergeSession = (identified: string) => {
              const capability = conciergeCapability;
              if (!capability || capability.sessionId !== `draft:${turnId}`) return;
              try {
                conciergeCapability = rebindLocalConciergeMcpTurnCapability({
                  token: capability.token,
                  provider: providerKind,
                  turnId,
                  evidenceDigest: createHash('sha256').update(message).digest('hex'),
                  fromSessionId: `draft:${turnId}`,
                  toSessionId: identified,
                });
                conciergeToken = conciergeCapability.token;
              } catch {
                revokeLocalConciergeMcpTurnCapability(capability.token);
                conciergeCapability = null;
                conciergeToken = null;
              }
            };
            const conciergeControl = {
              ...control,
              onSessionIdentified: (identified: string) => {
                control.onSessionIdentified?.(identified);
                adoptConciergeSession(identified);
              },
              onSessionResumable: (identified: string) => {
                // Announce the durable identity as soon as it is resumable so
                // the sidebar row becomes a real, openable session mid-turn.
                // Fork children stay unannounced until `session_adopted`.
                if (!forkAuthority && resumableSessionId !== identified) {
                  if (computerControl && computerBackend === 'skydive-reverse' && providerKind === 'codex') {
                    persistInitialSettings(identified);
                  }
                  send({ type: 'session_identified', slug: provisionalSlug, sessionId: identified });
                }
                resumableSessionId = identified;
                control.onSessionResumable?.(identified);
                adoptConciergeSession(identified);
                // Grants remembered under the turn id must follow the real
                // session; fork children rebind with their settings identity
                // once the provider proves persistence.
                if (!forkAuthority) rebindApprovalTurnSession(turnId, identified, {
                  browserWorkspaceOwner: `session:${providerKind}:${identified}`,
                });
                const target = { provider: providerKind, slug: provisionalSlug, sessionId: identified };
                // App MCPs got a `draft:<turnId>` session binding this turn.
                adoptAppSessionDraft(turnId, target);
                notificationTarget.current = { type: 'durable', ...target };
                adoptNotificationDraft(notificationDraftId, target);
                liveTurnRef.current?.updateIdentity(target);
                if (gitTurnCapture.current) {
                  try {
                    gitTurnCapture.current = adoptGitTurnCapture(gitTurnCapture.current.baselineId, {
                      ...target,
                      turnId,
                      providerHomeKey: sessionCatalogHomeIdentity(providerKind),
                    });
                  } catch {
                    // Finalization retries identity adoption after provider exit.
                  }
                }
              },
            };
            let retrySessionId = controlledSessionId;
            const retryControl = {
              ...conciergeControl,
              onSessionIdentified: (identified: string) => {
                retrySessionId = identified;
                conciergeControl.onSessionIdentified?.(identified);
              },
              onSessionResumable: (identified: string) => {
                retrySessionId = identified;
                conciergeControl.onSessionResumable?.(identified);
              },
            };
            return runWithUsageLimitAutoContinue({
              provider: providerKind,
              initialPrompt: controlledPrompt,
              signal,
              send: (event) => {
                send(event);
                // Park once the provider session exists: the draft completes
                // as a normal session (its reopen follows the wait through
                // runtime readback) while this route keeps waiting to continue.
                // Without a durable id there is nothing to adopt, so the
                // stream stays open as before.
                if (event.status !== 'waiting' || !retrySessionId) return;
                if (!streamClosed) {
                  try {
                    controller.enqueue(encoder.encode(`${JSON.stringify({
                      type: 'done',
                      reply: '',
                      slug: provisionalSlug,
                      sessionId: retrySessionId,
                      usageLimit: usageLimitWaitForSession(providerKind, retrySessionId),
                    })}\n`));
                  } catch {
                    // The client already disconnected.
                  }
                }
                closeStream();
              },
              waitScope: {
                turnId,
                getSessionId: () => retrySessionId,
              },
              runAttempt: async (attemptPrompt, markActivity) => {
                const backend = availableBackend(effectiveComputerBackend(providerKind, computerBackend));
                if (computerControl && backend === 'cua') {
                  await ensureSharedCuaDriverProvisioned({ trigger: 'session-opt-in' });
                }
                // The spawn spec reads the backend from this turn's settings row,
                // which a new session does not have yet.
                if (computerControl && backend !== DEFAULT_COMPUTER_BACKEND) {
                  setScopedSessionSettings({
                    provider: providerKind,
                    providerHomeKey: sessionCatalogHomeIdentity(providerKind),
                    sessionId: retrySessionId || `draft:${turnId}`,
                  }, {
                    permissionMode, ponytailMode, computerControl, computerBackend: backend,
                    obsidian, rea, capforge, cortexBuilder, chromeDevToolsTarget,
                  });
                }
                const iosSimulator = retrySessionId
                  ? await mintIosSimulatorTurnCapability({
                    provider: providerKind,
                    sessionId: retrySessionId,
                    turnId,
                    workspaceRoot: cwd,
                    mutations: permissionMode !== 'plan',
                  })
                  : null;
                const androidEmulator = retrySessionId
                  ? await mintAndroidEmulatorTurnCapability({
                    provider: providerKind, sessionId: retrySessionId, turnId,
                    workspaceRoot: cwd, mutations: permissionMode !== 'plan',
                  })
                  : null;
                const claudePerspective = claudeTurn && !voiceTurn && !cortexBuilder && surface !== 'chat-hud'
                  ? claudePerspectiveForTurn({ provider: providerKind, sessionId: retrySessionId || turnId, query: prompt })
                  : null;
                try {
                  return await engine.runTurn({
                chatGptWebAccess: 'cortex-chat',
                prompt: attemptPrompt,
                // A first provider call has no canonical id yet, so it inherits
                // the current global selection. Later controlled/goal runs resolve
                // again after the provider identifies its durable session.
                turnGuidance,
                turnReference: claudePerspective?.turnReference,
                systemPrompt: [
                  systemPrompt,
                  !voiceTurn && !cortexBuilder && surface !== 'chat-hud'
                    ? claudePerspective?.resolution.systemPrompt
                      ?? resolvePerspectiveForTurn({ provider: providerKind, sessionId: retrySessionId || turnId, query: prompt }).systemPrompt
                    : '',
                  !voiceTurn && !cortexBuilder && surface !== 'chat-hud'
                    ? resolveResponseStyleForTurn({ provider: providerKind, sessionId: retrySessionId || turnId }).systemPrompt
                    : '',
                ].filter(Boolean).join('\n\n'),
                cwd,
                sessionId: retrySessionId,
                sessionMetadataOrigin: forkAuthority ? { kind: 'fork', forkId: forkAuthority.forkId } : { kind: sessionOrigin },
                model,
                reasoning,
                fastMode,
                onDelta: (text) => {
                  if (text) markActivity();
                  send({ type: 'delta', text });
                },
                onEvent: (event) => {
                  markActivity();
                  send(event);
                },
                onApproval,
                permissionMode,
                approvalTurnId: turnId,
                approvalBaseUrl,
                holdProcess: true,
                computerControl,
                computerControlCuaMutation: computerControl && surface === 'chat-hud',
                sessionIdentity: { provider: providerKind, slug: provisionalSlug, sessionId: retrySessionId || `draft:${turnId}` },
                obsidian,
                appMcps: [
                  ...(rea ? [REA_APP_ID] : []),
                  ...(capforge ? [CAPFORGE_PRODUCT_ID] : []),
                ],
                crm: crmCapability,
                concierge: conciergeCapability,
                cortexBuilder,
                cortexContext: {
                  origin: capabilityOrigin,
                  surface: capabilitySurface,
                  sessionId: retrySessionId || turnId,
                  browserWorkspaceOwner: browserWorkspaceOwner.startsWith(`conversation:draft:${providerKind}:`)
                    ? browserWorkspaceOwner
                    : `session:${providerKind}:${retrySessionId || turnId}`,
                  approvalTurnId: turnId,
                  workspaceRoot: cwd,
                  chromeDevToolsTarget,
                  iosSimulator,
                  androidEmulator,
                },
                signal,
                control: retryControl,
                  });
                } finally {
                  await Promise.all([
                    revokeIosSimulatorTurnCapability(iosSimulator),
                    revokeAndroidEmulatorTurnCapability(androidEmulator),
                  ]);
                }
              },
            });
          },
        });
        const result = {
          ...engineResult,
          model: normalizeTurnModel(engineResult.model) || normalizeTurnModel(model),
        };
        completionIdentity.current = { slug: result.slug, sessionId: result.sessionId };
        notificationTarget.current = {
          type: 'durable',
          provider: providerKind,
          slug: result.slug,
          sessionId: result.sessionId,
        };
        adoptNotificationDraft(notificationDraftId, { provider: providerKind, slug: result.slug, sessionId: result.sessionId });
        // Providers that never report a resumable id mid-turn rebind here.
        if (!forkAuthority) rebindApprovalTurnSession(turnId, result.sessionId, {
          browserWorkspaceOwner: `session:${providerKind}:${result.sessionId}`,
        });
        if (forkAuthority && forkLease) {
          // A returned id alone does not prove that the provider persisted a
          // resumable child. Reopen the exact returned identity before the
          // durable receipt makes retries/adoption depend on it.
          const persisted = getEngine(providerKind).readSession(result.slug, result.sessionId);
          if (!persisted) throw Object.assign(new Error('The fork child was not persisted by its provider.'), { code: 'fork_persistence_unproven' });
          const targetSettingsIdentity = {
            provider: providerKind,
            providerHomeKey: sessionCatalogHomeIdentity(providerKind),
            sessionId: result.sessionId,
          } as const;
          adoptScopedSessionSettings(forkDraftSettingsIdentity!, targetSettingsIdentity, {
            permissionMode,
            ponytailMode,
            computerControl,
            computerBackend,
            obsidian,
            rea,
            capforge,
            cortexBuilder,
            chromeDevToolsTarget,
            responseStyleOverride,
            ...(voiceTurn ? { voiceNarration } : {}),
          });
          rebindApprovalTurnSession(turnId, result.sessionId, {
            settingsIdentity: targetSettingsIdentity,
            adoptLegacySettings: false,
            browserWorkspaceOwner: `session:${providerKind}:${result.sessionId}`,
          });
          adoptDurableSessionForkTarget({
            forkId: forkAuthority.forkId,
            lease: forkLease,
            target: { provider: providerKind, sessionId: result.sessionId, slug: result.slug, cwd },
          });
          send({
            type: 'session_adopted',
            forkId: forkAuthority.forkId,
            forkRequestId: forkAuthority.forkRequestId,
            dispatchId: forkLease.dispatchId,
            provider: providerKind,
            sessionId: result.sessionId,
            slug: result.slug,
            cwd,
          });
          forkLease = null;
        } else if (!forkAuthority && (ponytailMode !== 'off' || computerControl || obsidian || rea || capforge || cortexBuilder || voiceTurn || chromeDevToolsTarget !== 'isolated' || computerBackend !== DEFAULT_COMPUTER_BACKEND)) {
          persistInitialSettings(result.sessionId);
        }
        return result;
      };

      let titleJob: SessionTitleJob | null = titleStarter ? titleStarter(message) : null;
      try {
        crmCapability = mintCrmMcpTurnCapability({
          sessionId: `draft:${turnId}`,
          turnId,
          origin: approvalBaseUrl,
        });
        conciergeCapability = conciergeMcpEnabled
          ? mintLocalConciergeMcpTurnCapability({
              provider: providerKind,
              sessionId: `draft:${turnId}`,
              turnId,
              origin: approvalBaseUrl,
              evidenceDigest: createHash('sha256').update(message).digest('hex'),
              explicitCallConsent: hasExplicitLocalConciergeCallConsent(message),
              actualUserMessage: message,
            })
          : null;
        conciergeToken = conciergeCapability?.token || null;
        await handleGoalAwareTurn({
          providerKind,
          message,
          initialPrompt: finalPrompt,
          sessionIdHint: undefined,
          engine,
          runTurn,
          send,
        });
        liveTurnTerminal = 'done';
      } catch (e: any) {
        const appMcpDiagnostic = [
          ...(rea ? [REA_APP_ID] : []),
          ...(capforge ? [CAPFORGE_PRODUCT_ID] : []),
        ].map((appId) => currentAppMcpFailure(appId, appMcpTurnStartedAt)).find(Boolean) ?? null;
        if (!isStopInterruptError(e) && !appMcpDiagnostic) reportServerError(e, { operation: 'turn', provider: providerKind,
          route: '/api/session/new', method: 'POST' });
        // Fork children are adopted only through `session_adopted`, which
        // proves persistence; never hand out an unproven fork identity here.
        const strandedIdentity = !forkAuthority && !completionIdentity.current && resumableSessionId
          ? { slug: provisionalSlug, sessionId: resumableSessionId }
          : null;
        if (strandedIdentity) completionIdentity.current = strandedIdentity;
        const terminalIdentity = completionIdentity.current && !forkAuthority ? completionIdentity.current : {};
        const folderAccessDenied = isStopInterruptError(e) ? null : await folderAccessFailure(e, cwd);
        if (isStopInterruptError(e)) {
          send({ type: 'stopped', ...terminalIdentity });
          liveTurnTerminal = 'stopped';
        } else if (folderAccessDenied) {
          send({ type: 'error', ...folderAccessDenied, ...terminalIdentity });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'claude' && isClaudeManagedApiKeyFailure(e)) {
          send({ type: 'auth_required', ...providerApiKeyInvalidPayload('claude') });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'codex' && isCodexManagedApiKeyFailure(e)) {
          send({ type: 'auth_required', ...providerApiKeyInvalidPayload('codex') });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'claude' && await isClaudeCliLoginRequiredFailure(e)) {
          send({ type: 'auth_required', provider: 'claude_cli', ...claudeCliLoginRequiredPayload(e?.message) });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'codex' && isCodexCliLoginRequiredError(e)) {
          send({ type: 'auth_required', provider: 'codex_cli', ...codexCliLoginRequiredPayload(e?.message) });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'antigravity' && isAntigravityCliLoginRequiredError(e)) {
          send({ type: 'auth_required', provider: 'antigravity_cli', ...antigravityCliLoginRequiredPayload(e?.message) });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'grok' && isGrokCliLoginRequiredError(e)) {
          send({ type: 'auth_required', provider: 'grok_cli', ...grokCliLoginRequiredPayload(e?.message) });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'kimi' && isKimiCliPurchaseRequiredError(e)) {
          send({ type: 'auth_required', provider: 'kimi_cli', ...kimiCliPurchaseRequiredPayload(e?.message) });
          liveTurnTerminal = 'error';
        } else if (providerKind === 'kimi' && isKimiCliLoginRequiredError(e)) {
          send({ type: 'auth_required', provider: 'kimi_cli', ...kimiCliLoginRequiredPayload(e?.message) });
          liveTurnTerminal = 'error';
        } else {
          recordDebugFailure({ provider: providerKind, sessionId: null, message: e?.message || 'Send failed' });
          send({
            type: 'error',
            error: e?.message || 'Send failed',
            code: appMcpDiagnostic ? 'app_mcp_failed' : typeof e?.code === 'string' ? e.code : undefined,
            ...(appMcpDiagnostic ? { diagnosticContext: appMcpDiagnostic } : {}),
            ...terminalIdentity,
          });
          liveTurnTerminal = 'error';
        }
      } finally {
        if (gitTurnCapture.current) {
          try {
            const durableIdentity = forkAuthority && forkLease ? null : completionIdentity.current;
            const finalized = finalizeGitTurnCapture(gitTurnCapture.current.baselineId, {
              status: liveTurnTerminal,
              identity: {
                slug: durableIdentity?.slug || provisionalSlug,
                sessionId: durableIdentity?.sessionId || resumableSessionId || `draft:${turnId}`,
                turnId,
                provider: providerKind,
                providerHomeKey: sessionCatalogHomeIdentity(providerKind),
              },
            });
            send({
              type: 'change_summary',
              changeSummary: {
                baselineId: finalized.baselineId,
                scope: 'turn',
                createdAt: finalized.createdAt,
                repoRoot: finalized.repoRoot,
                branch: finalized.branch,
                head: finalized.head,
                summary: finalized.summary,
                files: finalized.files,
                state: finalized.state,
                turnId: finalized.turnId,
              },
            });
          } catch {
            // Review persistence must not interfere with provider cleanup.
          }
        }
        if (notifySession && completionIdentity.current) {
          try {
            publishSessionCompletion({
              requestId: turnId,
              provider: providerKind,
              slug: completionIdentity.current.slug,
              sessionId: completionIdentity.current.sessionId,
              label: sessionNotificationTitle({
                provider: providerKind,
                slug: completionIdentity.current.slug,
                sessionId: completionIdentity.current.sessionId,
                fallbackMessage: message,
              }),
              body: sessionNotificationBody(providerKind, completionIdentity.current.sessionId, notificationReply),
              outcome: liveTurnTerminal,
            });
          } catch {
            // Observability must never block provider, approval, or stream cleanup.
          }
        }
        if (crmCapability) revokeCrmMcpTurnCapability(crmCapability.token);
        if (conciergeCapability) revokeLocalConciergeMcpTurnCapability(conciergeCapability.token);
        conciergeToken = null;
        req.signal.removeEventListener('abort', onAbort);
        unregisterActiveTurn(turnId);
        unregisterApprovalTurn(turnId, 'deny');
        liveTurnRef.current?.finish(liveTurnTerminal);
        // Named only after the turn ends: a mid-turn rename races the thread writer.
        // Tracked before the stream closes, so the renderer's first poll sees it.
        // The agent's own rename (session_rename) wins over a generated title.
        const renameQueued = hasQueuedSessionRename(turnId);
        if (titleJob) {
          if (completionIdentity.current && !renameQueued) {
            trackSessionTitleJob(providerKind, completionIdentity.current.sessionId, titleJob.apply(completionIdentity.current));
          } else {
            titleJob.cancel();
          }
          titleJob = null;
        }
        if (renameQueued) {
          const identity = completionIdentity.current;
          const settled = settleQueuedSessionRename(turnId, identity ? { provider: providerKind, ...identity } : null);
          if (identity) trackSessionTitleJob(providerKind, identity.sessionId, settled.then((outcome) => (outcome?.ok ? outcome.rename.title : null)));
          const renameOutcome = await settled;
          if (renameOutcome && !streamClosed && surface === 'cortex-window') send(queuedSessionRenameEvent(renameOutcome));
        }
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

async function publishGeneratedSessionTitle(provider: 'codex' | 'claude', slug: string, sessionId: string): Promise<void> {
  sessionResponseCache().invalidate(sessionResponseIdentity(provider, sessionCatalogHomeIdentity(provider), slug, sessionId));
  await bestEffortRefreshSessionCatalogAfterMutation(provider);
}

/** Providers whose new chats get a generated title after their first turn. */
const NEW_SESSION_TITLE_JOBS: Partial<Record<string, (message: string) => SessionTitleJob>> = {
  codex: (message) => startCodexThreadTitleJob(message, async (slug, sessionId, name) => {
    await renameCodexSession(slug, sessionId, name);
    await publishGeneratedSessionTitle('codex', slug, sessionId);
  }),
  claude: (message) => startClaudeSessionTitleJob(message, async (slug, sessionId, name) => {
    appendClaudeSessionAiTitle(slug, sessionId, name);
    await publishGeneratedSessionTitle('claude', slug, sessionId);
  }),
};

function localDateSlug(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function titleSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || `chat-${Date.now()}`;
}

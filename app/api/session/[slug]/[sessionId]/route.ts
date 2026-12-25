import { recordDebugFailure } from '@/lib/session-debug/store';
import { setComputerBackendPreference, setComputerControlPreference } from '@/lib/computer-control-preference';
import { deleteProviderSession } from '@/lib/session-delete';
import { isPointerContextMode } from '@/lib/pointer-context/settings';
import { conditionalJsonResponse } from '@/lib/http/conditional-json';
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { NextResponse } from 'next/server';
import { clearSubagentServerCaches } from '@/lib/subagents';
import { EXTERNAL_SESSION_ACTIVE_CODE, externalSessionActiveMessage } from '@/lib/external-session-observation';
import { claudeDesktopRuntime } from '@/lib/external-session/claude-desktop-runtime';
import {
  clearSessionApprovalGrants,
  pendingApprovalForTurn,
  registerApprovalTurn,
  requestApproval,
  resolveSessionApprovals,
  resolveTurnApprovals,
  setSessionApprovalMode,
  unregisterApprovalTurn,
  unregisterSessionApprovals,
} from '@/lib/approval-registry';
import { isStopInterruptError } from '@/lib/interrupt-registry';
import { reportServerError } from '@/lib/observability/server';
import { hostControlledTurnSelection, resolveAgentTurnConfig } from '@/lib/agent-models';
import { resolveFastModeTurnConfig } from '@/lib/agent-fast-mode';
import { browserMemoryFromBody, runtimeMemoryForSurface, systemPromptFromBody, withRuntimeMemory } from '@/lib/browser-memory';
import { withSurfaceContext, surfaceContextBlockFor } from '@/lib/surface-context';
import { memoryContextForTurn } from '@/lib/memory';
import { browserContextForResumedTurn, memoryForResumedTurn } from '@/lib/memory/delivered';
import { compileSessionMergeArchive, consumePendingMerges, readPendingMergesForParent, SESSION_MERGE_SYSTEM_PROMPT } from '@/lib/session-fork/merge';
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
import {
  CODEX_EXTERNAL_TURN_ACTIVE_CODE,
  codexHarnessExternalTurnActiveMessage,
} from '@/lib/codex-external-turn';
import { isCodexHarnessProvider } from '@/lib/codex-harness-provider';
import { runControlledTurn } from '@/lib/controlled-turn-runner';
import { beginGitTurnCapture, finalizeGitTurnCapture, type GitTurnRecord } from '@/lib/git-review';
import { runWithUsageLimitAutoContinue, supersedeUsageLimitWait, usageLimitWaitForSession } from '@/lib/usage-limit-continuation';
import { registerLiveTurn } from '@/lib/live-turn-broker';
import { createSessionEventSink, type LiveTurnRef } from '@/lib/session-event-sink';
import { getEngine, normalizeEngineKind } from '@/lib/engines';
import { resolveCachedSessionSummary, resolveSessionDirectory } from '@/lib/engines/session-directory';
import { sessionResponseCache, sessionResponseIdentity } from '@/lib/session-transcripts/response-cache';
import { sessionJsonBody } from '@/lib/session-transcripts/json-response';
import { sessionResponseSource } from '@/lib/session-transcripts/response-source';
import type { ApprovalCallbackOptions, ApprovalRequest, EngineKind, PermissionMode } from '@/lib/engines/types';
import { isPermissionMode } from '@/lib/permission-mode';
import {
  isPonytailMode,
  ponytailSupportedForProvider,
  ponytailSystemPrompt,
} from '@/lib/ponytail';
import { revokeInternalBrowserCapabilities } from '@/lib/internal-browser-capability';
import { chromeDevToolsMcpRuntimeStatus } from '@/lib/chrome-devtools-mcp';
import { chromeDevToolsTargetSystemPrompt, normalizeChromeDevToolsTarget } from '@/lib/chrome-devtools-target';
import { handleGoalAwareTurn } from '@/lib/goal-loop';
import { resolvePerspectiveForTurn } from '@/lib/perspectives/resolve';
import { claudePerspectiveForTurn } from '@/lib/engines/claude-turn-guidance';
import { deleteBrainHistory } from '@/lib/perspectives/history';
import { resolveResponseStyleForTurn } from '@/lib/response-style/resolve';
import { parseResponseStyleCommand, responseStyleOverrideForCommand } from '@/lib/response-style/commands';
import { assertCanonicalResponseStyleSession } from '@/lib/response-style/session';
import { effectiveComputerBackend, isComputerBackend } from '@/lib/computer-backend';
import { prefersSkyreverse, availableBackend } from '@/lib/skyreverse-runtime';
import { clearSkyreverseUnavailable, skyreversePlanAccess } from '@/lib/skydive-reverse-entitlement';
import { controllableTurnIdForSession, hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { parseGoalCommand } from '@/lib/goals';
import {
  clearComputerControlStopFile,
  releaseCuaDriverSession,
  releaseDeskDiveSession,
  writeComputerControlStopFile,
} from '@/lib/computer-control';
import {
  deleteSessionSettingsForIdentity,
  findRawSessionBackend,
  getScopedSessionSettings,
  scopedSessionSettingsKey,
  materializeScopedSessionPermissionMode,
  setScopedSessionSettings,
} from '@/lib/session-settings';
import { bestEffortRefreshSessionCatalogAfterMutation, sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { tryAcquireSessionTurn } from '@/lib/session-turn-gate';
import { loadSettings } from '@/lib/settings';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';
import { closeMuseCodeHosts } from '@/lib/meta-model-api/muse-code-host';
import { isMuseCodeProjection } from '@/lib/meta-model-api/muse-code-projection';
import { cortexSkillContextForSurface, cortexSkillInlineForMessage, type CortexContextBackend } from '@/lib/cortex-skills/registry';
import { metaTurnUsesMuseCode } from '@/lib/engines/meta';
import { isContextCompactionActive } from '@/lib/context-control-registry';
import { registerActiveTurn, unregisterActiveTurn } from '@/lib/turn-control-registry';
import { isSessionRemoteControlRunning, sendToSessionRemoteControl } from '@/lib/claude-remote-control/session-manager';
import { supportsSessionRemoteControl } from '@/lib/claude-remote-control/types';
import { publishSessionCompletion } from '@/lib/session-completion-feed';
import { sessionNotificationsEnabled } from '@/lib/session-notification-policy';
import { sessionNotificationBody, sessionNotificationTitle } from '@/lib/session-notification-presentation';
import type { ChatMessage } from '@/lib/types';
import { deleteSessionDisplayName, readSessionDisplayName } from '@/lib/display-names';
import { pruneSessionPins } from '@/lib/session-pins';
import { pruneProjectPin } from '@/lib/project-pins';
import { pruneProjectTagAssignment } from '@/lib/project-tags';
import { SESSION_RENAME_USES_DISPLAY_STORE } from '@/lib/session-rename-capabilities';
import { normalizeTurnModel } from '@/lib/turn-model';
import { workspaceSystemPrompt } from '@/lib/workspace-system-prompt';
import { installedAppAuthoringSystemPrompt } from '@/lib/installed-apps/authoring-guidance';
import { openbotWorkspaceSystemPromptHint } from '@/lib/openbot-workspace';
import { voiceInterruptionPrompt, voiceSystemPrompt } from '@/lib/voice/system-prompt';
import { applyVoiceModelPolicy } from '@/lib/voice/routing';
import { hasInternalBrowserActionIntent } from '@/lib/internal-browser-intent';
import { REA_APP_ID, reaSupportedForProvider } from '@/lib/rea';
import { currentAppMcpFailure } from '@/lib/appstore/mcp-diagnostics';
import { reaInstalled } from '@/lib/rea-server';
import { normalizeRealtimePersona, REALTIME_PERSONA_PRESETS } from '@/lib/voice/persona';
import { mintIosSimulatorTurnCapability, revokeIosSimulatorTurnCapability } from '@/lib/ios-simulator/capability';
import { mintAndroidEmulatorTurnCapability, revokeAndroidEmulatorTurnCapability } from '@/lib/android-emulator/capability';
import {
  getRealtimeSession,
  updateRealtimePermissionMode,
  updateRealtimePersonality,
  updateRealtimePonytailMode,
} from '@/lib/voice/codex-realtime-session';
import {
  isVoiceFilterPreset,
  isVoiceModePreference,
  isVoiceNarrationVerbosity,
  normalizeVoiceLanguage,
} from '@/lib/voice/types';
import { stopSideChatsForSession } from '@/lib/session-side-chat/service';
import { chatLockForTarget, readChatLockConversation } from '@/lib/chat-lock/service';
import { touchHeldCodexThread } from '@/lib/engines/codex-held-threads';
import { queuedSessionRenameEvent, settleQueuedSessionRename } from '@/lib/session-rename-queue';
import { folderAccessFailure, folderAccessSendBlock } from '@/lib/folder-access/errors';
import { ensureSharedCuaDriverProvisioned } from '@/lib/cua-driver/provision';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SESSION_PAGE_SIZE = 500;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const url = new URL(req.url);
  const provider = url.searchParams.get('provider');
  const providerKind = normalizeEngineKind(provider) || loadSettings().defaultProvider;

  if (chatLockForTarget({ provider: providerKind, slug, sessionId }) && url.searchParams.get('runtime') !== '1') {
    // Enforce the access lease before file-path/metadata/cache branches can
    // expose provider-global cwd/title facts. The ordinary read below reuses
    // the same in-memory encrypted snapshot.
    readChatLockConversation({ provider: providerKind, slug, sessionId });
  }

  if (url.searchParams.get('runtime') === '1') {
    // An open chat keeps its warm Codex process (codex-held-threads idle hold) alive.
    if (isCodexHarnessProvider(providerKind)) touchHeldCodexThread(sessionId);
    // A usage-limit wait is parked, not working: the renderer shows the turn
    // as done (no Stop/steer re-attach) and follows `usageLimit` instead.
    const usageLimit = usageLimitWaitForSession(providerKind, sessionId);
    const activeTurnId = usageLimit ? null : controllableTurnIdForSession(providerKind, sessionId);
    return conditionalJsonResponse(req, {
      activeTurn: !usageLimit && hasActiveTurnForSession(providerKind, sessionId),
      activeTurnId,
      pendingApproval: pendingApprovalForTurn(activeTurnId),
      usageLimit,
    });
  }

  if (url.searchParams.has('filePath')) {
    const engine = getEngine(provider);
    const filePath = engine.getSessionFilePath?.(slug, sessionId) ?? null;
    return NextResponse.json({ filePath });
  }

  try {
    const engine = getEngine(provider);
    if (url.searchParams.get('metadata') === '1') {
      const directory = resolveSessionDirectory(providerKind, slug, sessionId);
      const cwd = directory.supported ? directory.cwd : engine.getProjectDirectory?.(slug) ?? null;
      return NextResponse.json({ cwd, settings: effectiveSessionSettings(providerKind, sessionId, cwd) },
        { headers: { 'Cache-Control': 'no-store' } });
    }
    const displayName = SESSION_RENAME_USES_DISPLAY_STORE[providerKind]
      ? readSessionDisplayName(providerKind, slug, sessionId)
      : null;
    const requestedLimit = isCodexHarnessProvider(providerKind)
      ? boundedInteger(url.searchParams.get('limit'), 1, MAX_SESSION_PAGE_SIZE)
      : null;
    const responseIdentity = sessionResponseIdentity(providerKind, sessionCatalogHomeIdentity(providerKind), slug, sessionId);
    const responseCache = sessionResponseCache();
    const source = sessionResponseSource(providerKind, engine, slug, sessionId);
    const sourceVersion = source ? JSON.stringify([source.version, displayName]) : null;
    // Owned turns can begin before the provider writes; persisted active turns
    // are never admitted. Compaction also bypasses retained inactive bytes.
    const ownedActivity = hasActiveTurnForSession(providerKind, sessionId) || isContextCompactionActive(providerKind, sessionId);
    if (ownedActivity) responseCache.invalidate(responseIdentity);
    const responseEntry = responseCache.peek(responseIdentity, sourceVersion);
    if (responseEntry && sourceVersion) {
      const responseCwd = providerKind === 'claude' ? engine.getProjectDirectory?.(slug) ?? null : responseEntry.representation.cwd;
      const representation = {
        ...responseEntry.representation,
        title: displayName ?? responseEntry.representation.title,
        cwd: responseCwd,
        settings: effectiveSessionSettings(providerKind, sessionId, responseCwd),
        limit: requestedLimit,
        before: requestedLimit
          ? boundedInteger(url.searchParams.get('before'), 0, responseEntry.representation.messageCount) ?? responseEntry.representation.messageCount
          : null,
      };
      const etag = sessionRepresentationEtag(representation);
      const hit = responseCache.get(responseIdentity, sourceVersion, etag);
      if (hit) {
        const headers = new Headers({ 'Cache-Control': 'no-store', ETag: etag });
        if (requestEtagMatches(req.headers.get('if-none-match'), etag)) {
          return new NextResponse(null, { status: 304, headers });
        }
        headers.set('Content-Type', 'application/json');
        return new NextResponse(hit.body, { headers });
      }
    }
    const cached = resolveCachedSessionSummary(providerKind, slug, sessionId);
    if (cached.supported && cached.summary) {
      const cachedSettings = effectiveSessionSettings(providerKind, sessionId, cached.summary.cwd);
      const cachedPageBefore = requestedLimit
        ? boundedInteger(url.searchParams.get('before'), 0, cached.summary.messageCount) ?? cached.summary.messageCount
        : null;
      const cachedEtag = sessionRepresentationEtag({
        revision: cached.summary.revision,
        title: displayName ?? cached.summary.title,
        cwd: cached.summary.cwd,
        messageCount: cached.summary.messageCount,
        activeTurn: cached.summary.activeTurn,
        settings: cachedSettings,
        limit: requestedLimit,
        before: cachedPageBefore,
      });
      if (requestEtagMatches(req.headers.get('if-none-match'), cachedEtag)) {
        return new NextResponse(null, {
          status: 304,
          headers: new Headers({ 'Cache-Control': 'no-store', ETag: cachedEtag }),
        });
      }
    }

    const conversation = engine.readSession(slug, sessionId);
    const title = displayName ?? conversation.title;
    // `slug` is a lossy display/storage identifier. Return the engine's
    // canonical directory so clients that need a real filesystem cwd (such as
    // Codex realtime voice) never accidentally send the sidebar label instead.
    const sessionDirectory = resolveSessionDirectory(providerKind, slug, sessionId);
    const cwd = sessionDirectory.supported
      ? sessionDirectory.cwd
      : engine.getProjectDirectory?.(slug) ?? null;
    const settings = effectiveSessionSettings(providerKind, sessionId, cwd);
    const totalMessages = conversation.messages.length;
    const pageBefore = requestedLimit
      ? boundedInteger(url.searchParams.get('before'), 0, totalMessages) ?? totalMessages
      : null;
    const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
    const representation = {
      revision: conversation.revision || '', title, cwd, messageCount: totalMessages,
      activeTurn: conversation.activeTurn === true, settings, limit: requestedLimit, before: pageBefore,
    };
    if (conversation.revision) {
      const etag = sessionRepresentationEtag(representation);
      responseHeaders.set('ETag', etag);
      if (requestEtagMatches(req.headers.get('if-none-match'), etag)) {
        return new NextResponse(null, { status: 304, headers: responseHeaders });
      }
    }
    const pageStart = requestedLimit ? Math.max(0, pageBefore! - requestedLimit) : 0;
    const payload = requestedLimit ? {
        title,
        cwd,
        messages: conversation.messages.slice(pageStart, pageBefore!),
        pagination: {
          pageStart,
          pageEnd: pageBefore!,
          totalMessages,
          nextBefore: pageStart > 0 ? pageStart : null,
          estimatedContextTokens: estimateContextTokens(conversation.messages),
        },
        activeTurn: conversation.activeTurn === true,
        revision: conversation.revision,
        settings,
      } : {
      ...conversation,
      title,
      cwd,
      settings,
    };
    const { body, buffer } = sessionJsonBody(payload, Math.min(responseCache.maxEntryBytes, responseCache.maxBytes));
    const freshSource = sessionResponseSource(providerKind, engine, slug, sessionId);
    // A source/title race or live lifecycle falls through to ordinary readback.
    // Only successful, stable, inactive representations enter the byte cache.
    if (buffer && source && sourceVersion && freshSource?.version === source.version
      && conversation.revision === source.revision && !representation.activeTurn
      && !hasActiveTurnForSession(providerKind, sessionId) && !isContextCompactionActive(providerKind, sessionId)) {
      responseCache.put(responseIdentity, sourceVersion, responseHeaders.get('ETag')!, representation, buffer);
    }
    responseHeaders.set('Content-Type', 'application/json');
    return new NextResponse(body, { headers: responseHeaders });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: e.status || 500 });
  }
}

function settingsIdentity(provider: EngineKind, sessionId: string) {
  return { provider, providerHomeKey: sessionCatalogHomeIdentity(provider), sessionId } as const;
}

/**
 * What the UI shows for a session's Computer backend. A row that never picked
 * one on an entitled Codex account displays the priority backend it actually
 * runs; the stored row stays untouched so a lapsed entitlement falls back on
 * its own. Never persisted.
 */
function withPriorityBackendDisplay<T extends { computerBackend: string }>(provider: EngineKind, sessionId: string, settings: T): T {
  if (availableBackend('skydive-reverse') === 'cua') {
    return settings.computerBackend === 'skydive-reverse' ? { ...settings, computerBackend: 'cua' } : settings;
  }
  if (findRawSessionBackend(provider, sessionId) !== undefined || provider !== 'codex' || !prefersSkyreverse()) return settings;
  return { ...settings, computerBackend: 'skydive-reverse' };
}

function effectiveSessionSettings(provider: EngineKind, sessionId: string, cwd: string | null) {
  const persistedSettings = materializeScopedSessionPermissionMode(settingsIdentity(provider, sessionId), loadSettings().permissionMode);
  return withPriorityBackendDisplay(provider, sessionId, {
    ...persistedSettings,
    cortexBuilder: cortexBuilderEnabledForCwd(cwd, persistedSettings.cortexBuilder),
  });
}

function requestEtagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((candidate) => {
    const value = candidate.trim();
    if (value === '*') return true;
    return value.replace(/^W\//, '') === etag.replace(/^W\//, '');
  });
}

function sessionRepresentationEtag(value: {
  revision: string;
  title: string | null;
  cwd: string | null;
  messageCount: number;
  activeTurn: boolean;
  settings: unknown;
  limit: number | null;
  before: number | null;
}): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(value))
    .digest('base64url')
    .slice(0, 24);
  // The underlying rollout revision is an mtime/size validator rather than a
  // byte hash, so advertise the derived representation tag as weak.
  return `W/"${digest}"`;
}

function boundedInteger(value: string | null, min: number, max: number): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function estimateContextTokens(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => {
    let characters = message.role.length + message.text.length + (message.thinking?.length || 0);
    if (message.toolUses?.length) {
      try {
        characters += JSON.stringify(message.toolUses).length;
      } catch {
        // Ignore unserializable tool metadata in this display-only estimate.
      }
    }
    return sum + Math.ceil(characters / 4) + (message.images?.length || 0) * 1_000;
  }, 0);
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const { slug, sessionId } = await params;
  const provider = new URL(req.url).searchParams.get('provider');
  const providerKind = normalizeEngineKind(provider) || loadSettings().defaultProvider;
  const engine = getEngine(provider);

  if (!engine.deleteSession) {
    return NextResponse.json({ error: 'Deleting this session type is not supported' }, { status: 400 });
  }
  try {
    const { refreshed } = await deleteProviderSession({ engine, provider: providerKind, slug, sessionId });
    return NextResponse.json({ ok: true, refreshed });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Delete failed' }, { status: 500 });
  }
}

// A later off request must win even while the driver is being installed.
const pendingComputerOptIns = new Map<string, symbol>();

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  let { slug, sessionId } = await params;
  const body = await req.json().catch(() => ({}));
  const patch = body.settings && typeof body.settings === 'object' ? body.settings : body;
  const resetPermissions = body.resetPermissions === true;

  if ('computerControl' in patch && typeof patch.computerControl !== 'boolean') {
    return NextResponse.json({ error: 'settings.computerControl must be a boolean' }, { status: 400 });
  }
  if ('obsidian' in patch && typeof patch.obsidian !== 'boolean') {
    return NextResponse.json({ error: 'settings.obsidian must be a boolean' }, { status: 400 });
  }
  if ('rea' in patch && typeof patch.rea !== 'boolean') {
    return NextResponse.json({ error: 'settings.rea must be a boolean' }, { status: 400 });
  }
  if ('capforge' in patch && typeof patch.capforge !== 'boolean') {
    return NextResponse.json({ error: 'settings.capforge must be a boolean' }, { status: 400 });
  }
  if ('cortexBuilder' in patch && typeof patch.cortexBuilder !== 'boolean') {
    return NextResponse.json({ error: 'settings.cortexBuilder must be a boolean' }, { status: 400 });
  }
  if ('pointerContext' in patch && !isPointerContextMode(patch.pointerContext)) {
    return NextResponse.json({ error: 'settings.pointerContext must be auto, on, or off' }, { status: 400 });
  }
  if ('chromeDevToolsTarget' in patch && patch.chromeDevToolsTarget !== 'isolated' && patch.chromeDevToolsTarget !== 'cortex') {
    return NextResponse.json({ error: 'settings.chromeDevToolsTarget must be isolated or cortex' }, { status: 400 });
  }
  if ('permissionMode' in patch && !isPermissionMode(patch.permissionMode)) {
    return NextResponse.json({ error: 'settings.permissionMode must be default, plan, approve-all, or full' }, { status: 400 });
  }
  if ('ponytailMode' in patch && !isPonytailMode(patch.ponytailMode)) {
    return NextResponse.json({ error: 'settings.ponytailMode must be off, lite, full, or ultra' }, { status: 400 });
  }
  const patchProvider = normalizeEngineKind(new URL(req.url).searchParams.get('provider')) || loadSettings().defaultProvider;
  if (patch.rea === true && !reaSupportedForProvider(patchProvider)) {
    return NextResponse.json({ error: 'REA is currently supported for Claude, Codex, Meta, and Local sessions' }, { status: 400 });
  }
  if (patch.rea === true && !reaInstalled()) {
    return NextResponse.json({ error: 'Install REA from the App Store before enabling it for a session' }, { status: 409 });
  }
  if (patch.capforge === true && !installedSessionAppMcpAvailable(CAPFORGE_PRODUCT_ID, patchProvider)) {
    return NextResponse.json({ error: 'Install CapForge from the App Store before enabling it for a session' }, { status: 409 });
  }
  if (patch.ponytailMode !== undefined && patch.ponytailMode !== 'off' && !ponytailSupportedForProvider(patchProvider)) {
    return NextResponse.json({ error: 'Ponytail is not supported for Kimi sessions yet' }, { status: 400 });
  }
  if ('computerBackend' in patch && !isComputerBackend(patch.computerBackend)) {
    return NextResponse.json({ error: 'settings.computerBackend must be cua, deskdive, openai or skydive-reverse' }, { status: 400 });
  }
  if ('voiceNarration' in patch && !isVoiceNarrationVerbosity(patch.voiceNarration)) {
    return NextResponse.json({ error: 'settings.voiceNarration must be off, minimal, normal, or detailed' }, { status: 400 });
  }
  if ('voiceMode' in patch && !isVoiceModePreference(patch.voiceMode)) {
    return NextResponse.json({ error: 'settings.voiceMode must be auto, codex-realtime, or stt-tts' }, { status: 400 });
  }
  if ('voiceFilter' in patch && !isVoiceFilterPreset(patch.voiceFilter)) {
    return NextResponse.json({ error: 'settings.voiceFilter must be off, cinematic, or voice-conversion' }, { status: 400 });
  }
  if ('voiceName' in patch && patch.voiceName !== null && (typeof patch.voiceName !== 'string' || patch.voiceName.trim().length > 64)) {
    return NextResponse.json({ error: 'settings.voiceName must be a voice name or null' }, { status: 400 });
  }
  if ('voicePersona' in patch && (typeof patch.voicePersona !== 'string' || !(patch.voicePersona in REALTIME_PERSONA_PRESETS))) {
    return NextResponse.json({ error: 'settings.voicePersona is not a supported realtime persona' }, { status: 400 });
  }

  // The renderer may still own the draft while the executor already has
  // its real id. Resolve only the matching active voice session.
  const voice = (typeof patch.computerControl === 'boolean' || 'computerBackend' in patch) && sessionId.startsWith('draft-voice-')
    ? getRealtimeSession(sessionId) : undefined;
  if (voice && voice.cortexSessionId === sessionId && !voice.businessCall
      && voice.provider === patchProvider && voice.continuityIdentity?.providerHomeKey === sessionCatalogHomeIdentity(patchProvider)) {
    sessionId = voice.continuityIdentity.sessionId;
    slug = voice.slug || `draft-voice:${voice.id}`;
  }
  const identity = settingsIdentity(patchProvider, sessionId);
  const previousSettings = getScopedSessionSettings(identity);
  // Read once before this PATCH writes: the rollback below restores it, and
  // a default-filled backend must not materialize into a row that never
  // chose one (that pin is what used to defeat the priority lane).
  const storedBackendBeforePatch = findRawSessionBackend(patchProvider, sessionId);
  const sharedBackendBeforePatch = loadSettings().computerBackend;
  try {
    // Priority lane: a Codex session that never picked a backend gets Skyreverse
    // instead of CUA when its account is entitled. An explicit choice in this
    // request always wins; the stored row is left untouched so a lapsed
    // entitlement falls back to CUA on its own. (Backend resolution for the
    // turn itself happens in backendFor at spawn time.)
    if (patch.computerBackend === 'skydive-reverse') {
      const access = skyreversePlanAccess();
      if (access.eligible !== true) {
        return NextResponse.json({ error: 'Your ChatGPT plan cannot use Skyreverse', code: 'skyreverse_plan', plan: access.plan }, { status: 403 });
      }
      clearSkyreverseUnavailable();
    }
    const nextBackend = availableBackend(
      patch.computerBackend === undefined &&
      patchProvider === 'codex' &&
      storedBackendBeforePatch === undefined &&
      prefersSkyreverse()
        ? 'skydive-reverse'
        : effectiveComputerBackend(patchProvider, patch.computerBackend ?? previousSettings.computerBackend));
    if (typeof patch.computerControl === 'boolean') {
      const key = scopedSessionSettingsKey(identity);
      pendingComputerOptIns.delete(key);
      if (patch.computerControl && !previousSettings.computerControl && nextBackend === 'cua') {
        const request = Symbol();
        pendingComputerOptIns.set(key, request);
        try {
          await ensureSharedCuaDriverProvisioned({ trigger: 'session-opt-in' });
          if (pendingComputerOptIns.get(key) !== request
            || (voice && voice.continuityIdentity?.sessionId !== sessionId)) {
            return NextResponse.json({ error: 'Computer Use request superseded' }, { status: 409 });
          }
        } finally {
          if (pendingComputerOptIns.get(key) === request) pendingComputerOptIns.delete(key);
        }
      }
    }
    if (typeof patch.computerControl === 'boolean') setComputerControlPreference(patch.computerControl);
    if (patch.computerBackend !== undefined) setComputerBackendPreference(patch.computerBackend);
    const settings = setScopedSessionSettings(identity, {
      permissionMode: patch.permissionMode,
      ponytailMode: patch.ponytailMode,
      computerControl: patch.computerControl,
      // The first scoped PATCH starts from defaults. Keep the explicit
      // compatible legacy choice, never an entitlement or display default.
      computerBackend: patch.computerBackend ?? (storedBackendBeforePatch === previousSettings.computerBackend
        ? storedBackendBeforePatch : undefined),
      obsidian: patch.obsidian,
      rea: patch.rea,
      capforge: patch.capforge,
      cortexBuilder: patch.cortexBuilder,
      pointerContext: patch.pointerContext,
      chromeDevToolsTarget: patch.chromeDevToolsTarget,
      voiceNarration: patch.voiceNarration,
      voiceMode: patch.voiceMode,
      voiceName: patch.voiceName,
      voiceFilter: patch.voiceFilter,
      voicePersona: patch.voicePersona === undefined ? undefined : normalizeRealtimePersona(patch.voicePersona),
    });
    sessionResponseCache().invalidate(sessionResponseIdentity(patchProvider, identity.providerHomeKey, slug, sessionId));
    const realtimePermission = patch.permissionMode === undefined
      ? { updated: false, restartRequired: false }
      : updateRealtimePermissionMode(sessionId, settings.permissionMode);
    if (patch.ponytailMode !== undefined) {
      updateRealtimePonytailMode(sessionId, settings.ponytailMode);
    }
    if (patch.permissionMode !== undefined) {
      setSessionApprovalMode(sessionId, settings.permissionMode);
      if (settings.permissionMode === 'approve-all' || settings.permissionMode === 'full') {
        resolveSessionApprovals(sessionId, 'allow_always');
      } else if (settings.permissionMode === 'default' || resetPermissions) {
        clearSessionApprovalGrants(sessionId);
      }
    }
    if (patch.computerControl === false) {
      writeComputerControlStopFile(sessionId, 'toggle off');
      // A stop file cannot release an in-memory cua-driver client (Electron
      // owns that map, not this process). Best-effort and non-fatal: the
      // session-manager idle TTL is the backstop if this call fails.
      const releaseIdentity = {
        provider: patchProvider,
        slug,
        sessionId,
      };
      void releaseCuaDriverSession(releaseIdentity).catch((error) => {
        console.error('Failed to release cua-driver session on computerControl toggle-off:', error);
      });
      // No-op unless this session owns the DeskDive child.
      void releaseDeskDiveSession(releaseIdentity).catch((error) => {
        console.error('Failed to release DeskDive session on computerControl toggle-off:', error);
      });
    }
    if (patch.computerControl === true) clearComputerControlStopFile(sessionId);
    if (patch.voicePersona !== undefined) {
      try {
        await updateRealtimePersonality(
          sessionId,
          settings.voicePersona,
          loadSettings().cortexVoicePrompt,
        );
      } catch (cause) {
        // Persistence and the audible filter must not advance when the active
        // speech model rejected the replacement. Restore the complete settings
        // row because PATCH accepts multiple fields, then best-effort reassert
        // the previous speech persona in case the first RPC timed out after
        // reaching the provider. A default-filled backend is stripped again so
        // the rollback cannot pin a row that never chose one.
        if (storedBackendBeforePatch === undefined) {
          const { computerBackend: _rollbackBackend, ...rollbackRest } = previousSettings;
          setScopedSessionSettings(identity, rollbackRest);
        } else {
          setScopedSessionSettings(identity, previousSettings);
        }
        if ('computerControl' in patch) setComputerControlPreference(previousSettings.computerControl);
        if ('computerBackend' in patch) setComputerBackendPreference(sharedBackendBeforePatch);
        if (patch.permissionMode !== undefined) {
          updateRealtimePermissionMode(sessionId, previousSettings.permissionMode);
        }
        if (patch.ponytailMode !== undefined) {
          updateRealtimePonytailMode(sessionId, previousSettings.ponytailMode);
        }
        if ('computerControl' in patch) {
          if (previousSettings.computerControl) clearComputerControlStopFile(sessionId);
          else writeComputerControlStopFile(sessionId, 'settings rollback');
        }
        await updateRealtimePersonality(
          sessionId,
          previousSettings.voicePersona,
          loadSettings().cortexVoicePrompt,
        ).catch(() => false);
        const detail = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`Could not update the active realtime voice personality: ${detail}`);
      }
    }
    if (patchProvider === 'meta'
      && patch.computerControl !== undefined
      && previousSettings.computerControl !== settings.computerControl
      && isMuseCodeProjection(getEngine('meta').getSessionFilePath?.(slug, sessionId))) {
      // Muse binds session MCPs when a session is loaded. Retire the shared
      // host so the next turn reloads this exact session with the new Computer
      // opt-in; active leases drain on their original host.
      await closeMuseCodeHosts();
    }
    const provider = new URL(req.url).searchParams.get('provider');
    const cwd = getEngine(provider).getProjectDirectory?.(slug) ?? null;
    return NextResponse.json({
      settings: withPriorityBackendDisplay(patchProvider, sessionId, {
        ...settings,
        cortexBuilder: cortexBuilderEnabledForCwd(cwd, settings.cortexBuilder),
      }),
      realtimePermission,
    });
  } catch (e: any) {
    sessionResponseCache().invalidate(sessionResponseIdentity(patchProvider, identity.providerHomeKey, slug, sessionId));
    return NextResponse.json({ error: e?.message || 'Could not update session settings' }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ slug: string; sessionId: string }> },
) {
  const nativeAutomation = req.headers.get('x-cortex-native-automation') === '1';
  const notifySession = sessionNotificationsEnabled(req);
  const { slug, sessionId } = await params;
  const url = new URL(req.url);
  const queryProvider = normalizeEngineKind(url.searchParams.get('provider'));
  if (queryProvider === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta chats must be continued from Cortex.' },
      { status: 403 },
    );
  }
  const body = await req.json().catch(() => ({}));
  const message = (body.message as string | undefined)?.trim() ?? '';
  const surface = typeof body.surface === 'string' ? body.surface.trim() || undefined : undefined;
  const browserMemory = browserMemoryFromBody(body.browserMemory);
  let systemPrompt = systemPromptFromBody(body.systemPrompt);
  const voiceTurn = body.voice === true;
  const voiceSpoken = body.voiceSpoken !== false;
  const voiceLanguage = normalizeVoiceLanguage(body.voiceLanguage);
  const voiceInterruptedHeardPrefix = typeof body.voiceInterruptedHeardPrefix === 'string' ? body.voiceInterruptedHeardPrefix.trim() : '';
  const provider = (body.provider as string | undefined) || url.searchParams.get('provider');
  const settings = loadSettings();
  const providerKind = normalizeEngineKind(provider) || settings.defaultProvider;
  if (providerKind === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json(
      { code: 'meta_request_forbidden', error: 'Meta chats must be continued from Cortex.' },
      { status: 403 },
    );
  }
  const identity = settingsIdentity(providerKind, sessionId);
  const sessionSettings = withPriorityBackendDisplay(providerKind, sessionId, getScopedSessionSettings(identity));
  const capforgeActiveForTurn = sessionSettings.capforge
    && installedSessionAppMcpAvailable(CAPFORGE_PRODUCT_ID, providerKind);
  const sessionCwd = getEngine(providerKind).getProjectDirectory?.(slug) ?? null;
  const cortexBuilder = cortexBuilderEnabledForCwd(
    sessionCwd,
    body.cortexBuilder === true || sessionSettings.cortexBuilder,
  );
  const reaActiveForTurn = sessionSettings.rea && reaSupportedForProvider(providerKind)
    && !voiceTurn && !cortexBuilder && surface !== 'chat-hud';
  const responseStyleCommand = parseResponseStyleCommand(message, providerKind);
  if (responseStyleCommand) {
    if (responseStyleCommand.kind === 'invalid' || responseStyleCommand.kind === 'collision' || responseStyleCommand.kind === 'ambiguous') {
      return NextResponse.json({ error: responseStyleCommand.kind === 'collision'
        ? `/${responseStyleCommand.commandName} is also a native skill. Use the response-style control to select it.`
        : responseStyleCommand.kind === 'ambiguous'
          ? `/${responseStyleCommand.commandName} matches more than one installed response style. Use the response-style control to select one.`
        : `Usage: /${responseStyleCommand.commandName} [on|off|status]` }, { status: 400 });
    }
    try {
      assertCanonicalResponseStyleSession(providerKind, slug, sessionId);
      if (hasActiveTurnForSession(providerKind, sessionId) || getEngine(providerKind).readSession(slug, sessionId).activeTurn) {
        return NextResponse.json({ error: 'Response-style commands apply after the active turn. Stop it first or use the control for the next turn.' }, { status: 409 });
      }
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Session not found' }, { status: typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : 500 });
    }
    if (voiceTurn || cortexBuilder || surface === 'chat-hud' || !resolveResponseStyleForTurn({ provider: providerKind, sessionId, providerHomeKey: identity.providerHomeKey }).provider.supported) {
      return NextResponse.json({ error: 'Response-style commands are available only for ordinary typed Claude and Codex conversations.' }, { status: 409 });
    }
    const override = responseStyleOverrideForCommand(responseStyleCommand);
    if (responseStyleCommand.kind === 'on' && !override) {
      return NextResponse.json({ error: 'Install or select this response style before enabling it.' }, { status: 409 });
    }
    if (override) setScopedSessionSettings(identity, { responseStyleOverride: override });
    const resolution = resolveResponseStyleForTurn({ provider: providerKind, sessionId, providerHomeKey: identity.providerHomeKey });
    const text = responseStyleCommand.kind === 'status'
      ? `Response style: ${resolution.effectiveStyle?.name || (resolution.override === 'inherit' ? 'Use Cortex default' : 'Normal')}.`
      : 'Response-style preference saved. It applies on the next provider turn.';
    return new Response(`${JSON.stringify({ type: 'done', reply: text, sessionId, slug })}\n`, {
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' },
    });
  }
  // Builder tools stay attached after a manual opt-in. They also attach
  // automatically for the Builder Develop workspace, whose release policy is
  // intentionally different from every other project directory.
  // Concierge is machine-gated rather than permission-mode-gated. In
  // particular, Full/approve-all must not manufacture call or commit
  // authority; the turn capability is only transport to the host workflow.
  // Keep the business workflow out of Builder and every voice path. Only an
  // ordinary durable provider turn may receive this thin transport capability.
  // An installed Call Assistant grants the non-dialing Concierge flags.
  ensureCallAssistantGrantApplied();
  // Muse subscription turns have a smaller tool surface (guide-only
  // cortex_context, MCP management, optional Computer Control), so guidance
  // that names absent tools must be omitted for them.
  const contextBackend: CortexContextBackend = providerKind === 'meta' && metaTurnUsesMuseCode(sessionId) ? 'muse-subscription' : 'default';
  const museSubscriptionTurn = contextBackend === 'muse-subscription';
  // App Store event prompts are app-authored follow-ups, not a fresh user
  // request to place a phone call. Words such as "call watch_alert" must not
  // register direct-call tools and start a new Codex thread.
  const conciergeMcpEnabled = localConciergeFeatureFlags().mcp && !cortexBuilder && !voiceTurn && !museSubscriptionTurn && surface !== 'appstore';
  if (isContextCompactionActive(providerKind, sessionId)) {
    return NextResponse.json(
      { error: 'Context compression is running for this session. Wait for it to finish before sending another message.', code: 'context_compaction_in_progress' },
      { status: 409 },
    );
  }
  const cliUpdateProvider = cliUpdateProviderForEngine(providerKind);
  if (cliUpdateProvider && isCliUpdateRunningForEngine(providerKind)) {
    return NextResponse.json(
      { error: `A ${cliUpdateProvider} CLI update is in progress. Wait for it to finish before starting a turn.` },
      { status: 409 },
    );
  }
  // Absolute paths of attachments saved inside the session cwd (see /api/uploads).
  const attachments = Array.isArray(body.attachments)
    ? (body.attachments as unknown[]).filter((p): p is string => typeof p === 'string')
    : [];

  if (!message && !attachments.length) {
    return NextResponse.json({ error: 'Empty message' }, { status: 400 });
  }

  if (providerKind === 'claude' && !hasActiveTurnForSession(providerKind, sessionId)) {
    try {
      if (getEngine(providerKind).readSession(slug, sessionId).activeTurn === true || await claudeDesktopRuntime().isActive(slug, sessionId)) {
        return NextResponse.json({ error: externalSessionActiveMessage(providerKind), code: EXTERNAL_SESSION_ACTIVE_CODE }, { status: 409 });
      }
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Session unavailable' }, { status: 404 });
    }
  }
  // A Remote Control process owns this session (see lib/claude-remote-control/
  // session-manager.ts): hand the message to it rather than starting a second
  // writer. Its reply arrives through the usual external-transcript observation.
  if (supportsSessionRemoteControl(providerKind) && isSessionRemoteControlRunning(sessionId)) {
    const text = [message, ...attachments.map((file) => `@${file}`)].filter(Boolean).join('\n');
    if (!sendToSessionRemoteControl(sessionId, text)) {
      return NextResponse.json({ error: 'Remote Control is still connecting for this session. Try again in a moment.', code: 'remote_control_not_ready' }, { status: 409 });
    }
    return new Response(`${JSON.stringify({ type: 'done', reply: '', sessionId, slug, remoteControl: true })}\n`, {
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' },
    });
  }
  if (isCodexHarnessProvider(providerKind) && codexHarnessPersistedTurnActive(providerKind, slug, sessionId)) {
    return NextResponse.json(
      {
        error: codexHarnessExternalTurnActiveMessage(providerKind),
        code: CODEX_EXTERNAL_TURN_ACTIVE_CODE,
      },
      { status: 409 },
    );
  }
  // The session may have been created in another app (Cortex and W3I share
  // provider sessions), but macOS folder grants are per app: the first send
  // from this app must check its own access before starting the CLI.
  const folderAccessBlock = await folderAccessSendBlock(sessionCwd);
  if (folderAccessBlock) return NextResponse.json(folderAccessBlock, { status: 403 });

  lazyInstallCommandSkill(providerKind, message);
  const selection = hostControlledTurnSelection(
    providerKind,
    { model: body.model, reasoning: body.reasoning },
    settings,
  );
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
  if (voiceTurn) {
    systemPrompt = [
      systemPrompt,
      voiceSystemPrompt(voiceLanguage, { spoken: voiceSpoken }),
      voiceInterruptionPrompt(voiceInterruptedHeardPrefix),
    ].filter(Boolean).join('\n\n');
  }
  const capabilityOrigin = new URL(req.url).origin;
  const capabilitySurface = cortexBuilder ? 'builder' : 'cortex';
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
    ponytailSupportedForProvider(providerKind) ? ponytailSystemPrompt(sessionSettings.ponytailMode) : '',
    workspaceSystemPrompt(sessionCwd),
    claudeTurn ? '' : installedAppAuthoringSystemPrompt(message),
    cortexBuilder ? builderSystemPromptForCwd(sessionCwd) : '',
    chromeDevToolsMcpRuntimeStatus().installed && !museSubscriptionTurn ? chromeDevToolsTargetSystemPrompt(sessionSettings.chromeDevToolsTarget) : '',
    conciergeMcpEnabled ? LOCAL_CONCIERGE_PROVIDER_SYSTEM_PROMPT : '',
    cortexSkillContextForSurface(providerKind, capabilityOrigin, capabilitySurface, contextBackend),
    // A leading `/name` or explicit Sites Hosting invocation is known here, so
    // it ships with the turn instead of costing the model a discovery round
    // trip to fetch what Cortex could just hand it.
    claudeTurn ? '' : cortexSkillInlineForMessage(message, capabilityOrigin, capabilitySurface, contextBackend),
    // Recomputed every turn, not just the first: a long or resumed
    // conversation about a bot should not need the reminder to still be
    // sitting in scrollback for the model to see it.
    openbotWorkspaceSystemPromptHint(sessionCwd) || '',
  ]
    .filter(Boolean)
    .join('\n\n');
  // Automated dispatchers (the Crucix bridge) may pin their own mode, so a
  // subscription's autonomy is a property of that subscription rather than of
  // the user's global composer setting — raising it for one must not raise it
  // for every conversation.
  //
  // Voice turns run at the session's configured mode, same as typed turns.
  // Downgrading them to 'default' put codex in a workspace-write sandbox with no
  // network access, so the model could not reach this app's own localhost APIs
  // (notably the internal browser) and voice was strictly less capable than
  // text. Misheard-speech risk is covered by the destructive command guard in
  // lib/voice/approval.ts, which still forces an on-screen review for
  // rm/delete/force-push style operations.
  const requestedPermissionMode = isPermissionMode(body.permissionMode)
    ? body.permissionMode as PermissionMode
    : null;
  const permissionMode = requestedPermissionMode ?? sessionSettings.permissionMode;

  // Cortex-managed `/goal <condition>` turns run the condition itself as the
  // prompt. Claude Code has a native `/goal` command, so preserve the slash
  // command for Claude and let the CLI own the loop.
  const goalCommand = parseGoalCommand(message);
  const basePrompt = providerKind !== 'claude' && goalCommand?.kind === 'set' ? goalCommand.condition : message;

  // Hand the CLI a prompt that names the attached files so it reads them.
  const visiblePrompt = attachments.length
    ? `${basePrompt ? basePrompt + '\n\n' : ''}Attached files:\n${attachments
        .map((p) => `- ${p}`)
        .join('\n')}`
    : basePrompt;
  // Long-term memory rides in the same hidden runtime block as browser context
  // (stripBrowserMemory already keeps that block out of transcripts and titles),
  // so it never appears as user-authored text in the UI.
  const longTermMemory = await memoryForResumedTurn(
    memoryContextForTurn({ projectSlug: slug, query: visiblePrompt }),
    { provider: providerKind, slug, sessionId },
  );
  // Turns merged back from a continue-fork child ride this turn only; they are
  // consumed once the turn completes, so a failed turn keeps them pending.
  const pendingMerges = voiceTurn ? [] : readPendingMergesForParent({ provider: providerKind, sessionId });
  const mergeArchive = pendingMerges.length ? compileSessionMergeArchive(pendingMerges) : '';
  if (mergeArchive) systemPrompt = [systemPrompt, SESSION_MERGE_SYSTEM_PROMPT].filter(Boolean).join('\n\n');
  // A slash command must stay the first thing in the prompt.
  const restoredBrowserMemory = message.startsWith('/')
    ? ''
    : await browserContextForResumedTurn(browserMemoryFromBody(body.heldBrowserMemory), { provider: providerKind, slug, sessionId });
  const runtimeMemory = runtimeMemoryForSurface([browserMemory, restoredBrowserMemory, longTermMemory, mergeArchive].filter(Boolean).join('\n\n'), surface);
  // Host-authored surface context (e.g. "this is the Chat HUD") is trusted and
  // must be ordered ahead of the untrusted runtime-memory block below it.
  const prompt = withSurfaceContext(withRuntimeMemory(visiblePrompt, runtimeMemory), surfaceContextBlockFor(surface, sessionSettings.computerControl ? effectiveComputerBackend(providerKind, sessionSettings.computerBackend) : 'cua'));

  // Stream the turn as newline-delimited JSON so the reply renders token-by-token
  // (Claude) or word-by-word (Codex) in the UI instead of landing all at once:
  //   {"type":"delta","text":"…"}   — repeated as the model writes
  //   {"type":"message"}            — a new assistant text bubble begins
  //   {"type":"tool","name":"…","input":…} — the agent invoked a tool
  //   {"type":"done","reply":"…","sessionId":"…","slug":"…","model":"…"}
  //   {"type":"error","error":"…"}  — if the turn fails mid-stream
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let streamClosed = false;
      const liveTurnRef: LiveTurnRef = { current: null };
      let conciergeToken: string | null = null;
      let notificationTurnScope = '';
      let notificationReply = '';
      const sendRaw = createSessionEventSink({
        controller,
        encoder,
        liveTurn: liveTurnRef,
        notification: notifySession ? {
          provider: providerKind,
          label: () => sessionNotificationTitle({ provider: providerKind, slug, sessionId, fallbackMessage: message }),
          activation: () => ({ type: 'durable', provider: providerKind, slug, sessionId }),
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
      let liveTurnTerminal: 'done' | 'stopped' | 'error' = 'done';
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
      // Close the preparation-time race with an external Codex client that
      // started this task after the request-level check. This remains a
      // persisted-rollout guard, not ownership of the external process.
      if (providerKind === 'claude' && await claudeDesktopRuntime().isActive(slug, sessionId)) {
        send({ type: 'error', error: externalSessionActiveMessage(providerKind), code: EXTERNAL_SESSION_ACTIVE_CODE });
        closeStream();
        return;
      }
      if (isCodexHarnessProvider(providerKind) && codexHarnessPersistedTurnActive(providerKind, slug, sessionId)) {
        send({
          type: 'error',
          error: codexHarnessExternalTurnActiveMessage(providerKind),
          code: CODEX_EXTERNAL_TURN_ACTIVE_CODE,
        });
        closeStream();
        return;
      }
      if (isContextCompactionActive(providerKind, sessionId)) {
        send({
          type: 'error',
          error: 'Context compression is running for this session. Wait for it to finish before sending another message.',
          code: 'context_compaction_in_progress',
        });
        closeStream();
        return;
      }
      const turnId = crypto.randomUUID();
      const appMcpTurnStartedAt = Date.now();
      notificationTurnScope = turnId;
      let crmCapability: ReturnType<typeof mintCrmMcpTurnCapability> | null = null;
      let conciergeCapability: ReturnType<typeof mintLocalConciergeMcpTurnCapability> | null = null;
      // A new message supersedes a parked usage-limit wait on this session.
      await supersedeUsageLimitWait(providerKind, sessionId);
      const sessionTurnLease = tryAcquireSessionTurn(providerKind, sessionId, `typed:${turnId}`);
      if (!sessionTurnLease) {
        send({
          type: 'error',
          error: 'Another turn is already running for this session. Wait for it to finish or stop it before sending another message.',
          code: 'session_turn_in_progress',
        });
        closeStream();
        return;
      }
      const gitTurnCapture: { current: GitTurnRecord | null } = { current: null };
      liveTurnRef.current = registerLiveTurn({ turnId, provider: providerKind, slug, sessionId });
      liveTurnRef.current.publish({ type: 'user_message', text: visiblePrompt, timestamp: new Date().toISOString() });
      const approvalBaseUrl = new URL(req.url).origin;
      registerApprovalTurn({ turnId, sessionId, settingsIdentity: identity, send, permissionMode,
        browserWorkspaceOwner: `session:${providerKind}:${sessionId}`,
        handoffWindow: () => surface === 'cortex-window' && !voiceTurn && !cortexBuilder && !streamClosed });
      const onAbort = () => {
        streamClosed = true;
      };
      req.signal.addEventListener('abort', onAbort, { once: true });

      const turnControl = registerActiveTurn({
        turnId,
        provider: providerKind,
        slug,
        sessionId,
        initiation: nativeAutomation ? 'system' : 'user',
        label: sessionCwd ? path.basename(sessionCwd) : undefined,
        onEvent: send,
        onSteerAccepted: () => resolveTurnApprovals(turnId, 'deny'),
        onStopRequested: () => resolveTurnApprovals(turnId, 'deny'),
      });
      // Publish the turn id up front so the client can stop or steer the active
      // provider turn without coupling that control request to this stream.
      send({ type: 'turn', turnId });

      const onApproval = (approval: ApprovalRequest, options?: ApprovalCallbackOptions) => requestApproval(turnId, approval, options);
      const engine = getEngine(provider);
      // A /goal loop can call runTurn again for auto-continuation turns — track
      // whatever session id the engine actually returns so those turns keep
      // resuming the live conversation even if a provider ever rotates the id
      // on resume (defensive; today it's expected to stay the same).
      let currentSessionId = sessionId;
      let providerTurnAttempted = false;
      const runTurn = async (nextPrompt: string) => {
        if (!providerTurnAttempted && sessionCwd) {
          try {
            gitTurnCapture.current = beginGitTurnCapture({
              cwd: sessionCwd,
              slug,
              sessionId,
              turnId,
              provider: providerKind,
              providerHomeKey: identity.providerHomeKey,
              prompt: message,
            });
          } catch {
            // Git review is supplementary. Capture failure must not block a turn.
          }
        }
        providerTurnAttempted = true;
        const result = await runControlledTurn({
          control: turnControl,
          initialPrompt: nextPrompt,
          getSessionId: () => currentSessionId,
          setSessionId: (nextSessionId) => { currentSessionId = nextSessionId; },
          run: ({ prompt: controlledPrompt, sessionId: controlledSessionId, signal, control }) => {
            const conciergeControl = {
              ...control,
              onSessionIdentified: (identified: string) => {
                control.onSessionIdentified?.(identified);
                const capability = conciergeCapability;
                if (!capability || capability.sessionId === identified) return;
                try {
                  conciergeCapability = rebindLocalConciergeMcpTurnCapability({
                    token: capability.token,
                    provider: providerKind,
                    turnId,
                    evidenceDigest: createHash('sha256').update(message).digest('hex'),
                    fromSessionId: capability.sessionId,
                    toSessionId: identified,
                  });
                  conciergeToken = conciergeCapability.token;
                } catch {
                  revokeLocalConciergeMcpTurnCapability(capability.token);
                  conciergeCapability = null;
                  conciergeToken = null;
                }
              },
              onSessionResumable: (identified: string) => {
                control.onSessionResumable?.(identified);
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
                if (event.status !== 'waiting') return;
                // Park: the renderer treats the turn as done while this route
                // keeps waiting to continue after the reset. End the owner's
                // stream directly (not through the live-turn broker, whose
                // observers must not see a terminal for a turn still alive).
                const waitSessionId = retrySessionId || sessionId;
                if (!streamClosed) {
                  try {
                    controller.enqueue(encoder.encode(`${JSON.stringify({
                      type: 'done',
                      reply: '',
                      slug,
                      sessionId: waitSessionId,
                      usageLimit: usageLimitWaitForSession(providerKind, waitSessionId),
                    })}\n`));
                  } catch {
                    // The client already disconnected.
                  }
                }
                closeStream();
              },
              waitScope: {
                turnId,
                getSessionId: () => retrySessionId || sessionId,
              },
              runAttempt: async (attemptPrompt, markActivity) => {
                // The CUA driver download blocks the turn until it finishes; a
                // DeskDive session ships its backend in the app and must not wait.
                if (sessionSettings.computerControl && effectiveComputerBackend(providerKind, sessionSettings.computerBackend) === 'cua') {
                  await ensureSharedCuaDriverProvisioned({ trigger: 'session-opt-in' });
                }
                const iosSimulator = await mintIosSimulatorTurnCapability({
                  provider: providerKind,
                  sessionId: retrySessionId || sessionId,
                  turnId,
                  workspaceRoot: sessionCwd || undefined,
                  mutations: permissionMode !== 'plan',
                });
                const androidEmulator = await mintAndroidEmulatorTurnCapability({
                  provider: providerKind,
                  sessionId: retrySessionId || sessionId,
                  turnId,
                  workspaceRoot: sessionCwd || undefined,
                  mutations: permissionMode !== 'plan',
                });
                const claudePerspective = claudeTurn && !voiceTurn && !cortexBuilder && surface !== 'chat-hud'
                  ? claudePerspectiveForTurn({ provider: providerKind, sessionId: retrySessionId || sessionId, providerHomeKey: identity.providerHomeKey, query: visiblePrompt })
                  : null;
                try {
                  return await engine.runTurn({
                chatGptWebAccess: 'cortex-chat',
                slug,
                sessionId: retrySessionId,
                prompt: attemptPrompt,
                // Resolve inside the controlled callback: goal continuations and
                // resumed provider runs must observe a newly installed, removed,
                // or overridden style at their own turn boundary.
                turnGuidance,
                turnReference: claudePerspective?.turnReference,
                systemPrompt: [
                  systemPrompt,
                  !voiceTurn && !cortexBuilder && surface !== 'chat-hud'
                    ? claudePerspective?.resolution.systemPrompt
                      ?? resolvePerspectiveForTurn({ provider: providerKind, sessionId: retrySessionId || sessionId, providerHomeKey: identity.providerHomeKey, query: visiblePrompt }).systemPrompt
                    : '',
                  !voiceTurn && !cortexBuilder && surface !== 'chat-hud'
                    ? resolveResponseStyleForTurn({ provider: providerKind, sessionId: retrySessionId || sessionId, providerHomeKey: identity.providerHomeKey }).systemPrompt
                    : '',
                ].filter(Boolean).join('\n\n'),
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
                computerControl: sessionSettings.computerControl,
                computerControlCuaMutation: sessionSettings.computerControl && surface === 'chat-hud',
                sessionIdentity: { provider: providerKind, slug, sessionId: retrySessionId || sessionId },
                obsidian: sessionSettings.obsidian,
                appMcps: [
                  ...(reaActiveForTurn ? [REA_APP_ID] : []),
                  ...(capforgeActiveForTurn ? [CAPFORGE_PRODUCT_ID] : []),
                ],
                crm: crmCapability,
                concierge: conciergeCapability,
                cortexBuilder,
                cortexContext: {
                  origin: capabilityOrigin,
                  surface: capabilitySurface,
                  sessionId: retrySessionId,
                  browserWorkspaceOwner: `session:${providerKind}:${retrySessionId || sessionId}`,
                  approvalTurnId: turnId,
                  workspaceRoot: sessionCwd || undefined,
                  chromeDevToolsTarget: normalizeChromeDevToolsTarget(sessionSettings.chromeDevToolsTarget),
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
        const completed = {
          ...result,
          model: normalizeTurnModel(result.model) || normalizeTurnModel(model),
        };
        return completed;
      };

      try {
        crmCapability = mintCrmMcpTurnCapability({
          sessionId,
          turnId,
          origin: new URL(req.url).origin,
        });
        conciergeCapability = conciergeMcpEnabled
          ? mintLocalConciergeMcpTurnCapability({
              provider: providerKind,
              sessionId,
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
          initialPrompt: prompt,
          sessionIdHint: sessionId,
          engine,
          runTurn,
          send,
        });
        liveTurnTerminal = 'done';
        if (pendingMerges.length) {
          try {
            consumePendingMerges({ merges: pendingMerges });
          } catch {
            // Left pending: the next turn re-attaches it instead of losing it.
          }
        }
      } catch (e: any) {
        const appMcpDiagnostic = [
          ...(reaActiveForTurn ? [REA_APP_ID] : []),
          ...(capforgeActiveForTurn ? [CAPFORGE_PRODUCT_ID] : []),
        ].map((appId) => currentAppMcpFailure(appId, appMcpTurnStartedAt)).find(Boolean) ?? null;
        if (!isStopInterruptError(e) && !appMcpDiagnostic) reportServerError(e, { operation: 'turn', provider: providerKind,
          route: '/api/session/[slug]/[sessionId]', method: 'POST' });
        // Headers are already sent (status 200) once streaming starts, so the
        // failure is reported in-band as a final event rather than an HTTP error.
        const folderAccessDenied = isStopInterruptError(e) ? null : await folderAccessFailure(e, sessionCwd);
        if (isStopInterruptError(e)) {
          // A deliberate user stop, not a failure — end the stream cleanly.
          send({ type: 'stopped' });
          liveTurnTerminal = 'stopped';
        } else if (folderAccessDenied) {
          send({ type: 'error', ...folderAccessDenied });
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
          recordDebugFailure({ provider: providerKind, sessionId: currentSessionId, message: e?.message || 'Send failed' });
          send({
            type: 'error',
            error: e?.message || 'Send failed',
            code: appMcpDiagnostic ? 'app_mcp_failed' : typeof e?.code === 'string' ? e.code : undefined,
            ...(appMcpDiagnostic ? { diagnosticContext: appMcpDiagnostic } : {}),
          });
          liveTurnTerminal = 'error';
        }
      } finally {
        if (gitTurnCapture.current) {
          try {
            const finalized = finalizeGitTurnCapture(gitTurnCapture.current.baselineId, {
              status: liveTurnTerminal,
              identity: {
                slug,
                sessionId: currentSessionId,
                turnId,
                provider: providerKind,
                providerHomeKey: identity.providerHomeKey,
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
        if (notifySession && providerTurnAttempted) {
          try {
            publishSessionCompletion({
              requestId: turnId,
              provider: providerKind,
              slug,
              sessionId: currentSessionId,
              label: sessionNotificationTitle({ provider: providerKind, slug, sessionId: currentSessionId, fallbackMessage: message }),
              body: sessionNotificationBody(providerKind, currentSessionId, notificationReply),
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
        sessionTurnLease.release();
        liveTurnRef.current?.finish(liveTurnTerminal);
        // An agent-requested rename of this session waits for the turn to end,
        // and applies even when no Cortex window is reading this stream.
        const renameOutcome = await settleQueuedSessionRename(turnId, { provider: providerKind, slug, sessionId: currentSessionId });
        if (renameOutcome && !streamClosed && surface === 'cortex-window') send(queuedSessionRenameEvent(renameOutcome));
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

function codexHarnessPersistedTurnActive(provider: 'codex' | 'meta', slug: string, sessionId: string): boolean {
  try {
    return getEngine(provider).readSession(slug, sessionId).activeTurn === true;
  } catch {
    // Preserve the existing not-found/provider error path for malformed or
    // missing sessions; this helper only adds a best-effort concurrency guard.
    return false;
  }
}

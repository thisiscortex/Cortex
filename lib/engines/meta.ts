import fs from 'fs';
import { codexTradingSkillConfig, tradingSkillEnvironment } from '@/lib/trading-skill-activation';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { codexHarnessCapabilities } from '@/lib/codex-harness-capabilities';
import { claimCodexHarnessTurn, releaseCodexHarnessTurn } from '@/lib/codex-turn-claims';
import { createCodexRolloutReader, codexTurnBrowserConfig, settleCodexHarnessUnfinishedTurn } from '@/lib/engines/codex';
import { metaApiSecretEnvKeys, metaModelApiFeatureEnabled, readMetaApiCredential } from '@/lib/meta-model-api/config';
import { ensureMetaCredentialProxy } from '@/lib/meta-model-api/proxy';
import { metaAccessMode } from '@/lib/meta-model-api/access-mode';
import { runMuseCodeTurn } from '@/lib/meta-model-api/muse-code-turn';
import { isMuseCodeProjection } from '@/lib/meta-model-api/muse-code-projection';
import { META_CODEX_HOME, META_CODEX_SESSIONS_DIR, META_MODEL_API_DIR, DEFAULT_LOCAL_SESSION_CWD, findCodexBin } from '@/lib/paths';
import { cwdToSlug } from '@/lib/sessions';
import { loadSettings } from '@/lib/settings';
import { normalizeTurnModel } from '@/lib/turn-model';
import type { CompactContextInput, Engine, EngineGoal, EngineGoalStatus, RunTurnInput, RunTurnResult } from './types';
import {
  runAppServerCompaction,
  runAppServerGoalOperation,
  runAppServerThreadNameOperation,
  runAppServerThreadRevert,
  runAppServerTurn,
  type AppServerThreadTurn,
} from './codex-app-server';
import { invalidateCodexThreadNames } from './codex-thread-names';

const META_EXEC_TIMEOUT_MS = Number(process.env.META_MODEL_API_EXEC_TIMEOUT_MS || process.env.CODEX_EXEC_TIMEOUT_MS || 0);
export const META_MODEL_CONTEXT_WINDOW = 1_048_576;
export const META_MODEL_CATALOG_PATH = path.join(META_MODEL_API_DIR, 'model-catalog.json');
const reader = createCodexRolloutReader(META_CODEX_SESSIONS_DIR, 'meta');
export const metaSessionDirectory = reader.getSessionDirectory;
export const metaSessionPageSource = reader.getSessionPageSource;
export const metaSessionPageLifecycle = reader.reconcilePageLifecycle;
export const metaCachedSessionSummary = reader.getCachedSessionSummary;

export const metaEngine: Engine = {
  kind: 'meta',
  listProjects: reader.listProjects,
  getProjectDirectory: reader.getProjectDirectory,
  readSession: reader.readSession,
  runTurn: runMetaTurn,
  getContextStatus({ slug, sessionId }: { slug: string; sessionId: string }) {
    const status = reader.getContextStatus(slug, sessionId);
    // Muse Code compacts its own sessions; Cortex cannot trigger that yet.
    const file = reader.getSessionFilePath(slug, sessionId);
    if (!isMuseCodeProjection(file)) return status;
    return {
      ...(status || { usedTokens: 0, limitTokens: META_MODEL_CONTEXT_WINDOW, source: 'transcript-estimate' as const, automaticCompaction: true }),
      canCompact: false,
      unsupportedReason: 'Muse Code manages context compression for this subscription session.',
    };
  },
  compactContext: runMetaCompaction,
  getGoal(sessionId: string): Promise<EngineGoal | null> {
    return runMetaGoalOperation({ kind: 'get', threadId: sessionId });
  },
  setGoal(sessionId: string, objective: string, status: EngineGoalStatus = 'active'): Promise<EngineGoal> {
    return runMetaGoalOperation({ kind: 'set', threadId: sessionId, objective, status }).then((goal) => {
      if (!goal) throw Object.assign(new Error('Meta could not save this goal. Please try again.'), { status: 502 });
      return goal;
    });
  },
  updateGoalStatus(sessionId: string, status: EngineGoalStatus): Promise<EngineGoal | null> {
    return runMetaGoalOperation({ kind: 'status', threadId: sessionId, status });
  },
  async clearGoal(sessionId: string): Promise<void> {
    await runMetaGoalOperation({ kind: 'clear', threadId: sessionId });
  },
  getSessionFilePath: reader.getSessionFilePath,
  getSessionExportFilePath: reader.getSessionExportFilePath,
  getSessionArtifactPaths: reader.getSessionArtifactPaths,
  deleteSession(slug, sessionId) {
    const rollout = reader.findRollout(sessionId);
    if (rollout && isMuseCodeProjection(rollout.filePath)) {
      throw Object.assign(new Error('Delete this Muse Code session in Muse Code. Cortex cannot remove its provider-owned log yet.'), { status: 409 });
    }
    return reader.deleteSession(slug, sessionId);
  },
};

async function runMetaTurn({
  sessionId,
  prompt,
  systemPrompt,
  cwd: inputCwd,
  model,
  reasoning,
  onDelta,
  onEvent,
  onApproval,
  permissionMode,
  approvalTurnId,
  computerControl,
  computerControlCuaMutation,
  sessionIdentity,
  obsidian,
  crm,
  concierge,
  cortexBuilder,
  cortexContext,
  appMcps,
  providerBrowserAccess,
  control,
  signal,
}: RunTurnInput): Promise<RunTurnResult> {
  const projection = sessionId ? reader.findRollout(sessionId) : null;
  if (projection && isMuseCodeProjection(projection.filePath)) {
    const selectedMode = metaAccessMode() === 'subscription';
    try {
      return await runMuseCodeTurn({ sessionId, prompt, systemPrompt, cwd: inputCwd || projection.cwd || DEFAULT_LOCAL_SESSION_CWD,
        model: selectedMode ? model : undefined, reasoning: selectedMode ? reasoning : undefined,
        onDelta, onEvent, onApproval, permissionMode, control, signal, cortexContext, approvalTurnId,
        computerControl, computerControlCuaMutation, sessionIdentity }, projection.filePath);
    } finally { reader.invalidate(); }
  }
  if (!sessionId && metaAccessMode() === 'subscription') {
    if (!metaModelApiFeatureEnabled()) {
      throw Object.assign(new Error('Meta has not been turned on for this Cortex app yet.'), { status: 403, code: 'meta_disabled' });
    }
    try {
      return await runMuseCodeTurn({ prompt, systemPrompt, cwd: inputCwd || DEFAULT_LOCAL_SESSION_CWD,
        model, reasoning, onDelta, onEvent, onApproval, permissionMode, control, signal, cortexContext, approvalTurnId,
        computerControl, computerControlCuaMutation, sessionIdentity }, null);
    } finally { reader.invalidate(); }
  }
  const runtime = await metaRuntime();
  const settings = loadSettings();
  const selectedModel = model || settings.agentModelByProvider.meta;
  if (!selectedModel) {
    throw Object.assign(new Error('Choose a Meta model, then try again.'), { status: 400, code: 'meta_model_unavailable' });
  }
  const existing = sessionId ? reader.findRollout(sessionId) : null;
  const cwd = inputCwd || existing?.cwd || DEFAULT_LOCAL_SESSION_CWD;
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(META_CODEX_HOME, { recursive: true, mode: 0o700 });

  // Meta has its own rollout root, so its claim must never settle or mask a
  // normal Codex turn with the same external thread id.
  let claimedSessionId = '';
  let providerTurnStarted = false;
  const claimControl = {
    ...control,
    onSessionIdentified: (identified: string) => {
      claimedSessionId = identified;
      claimCodexHarnessTurn('meta', identified);
      control?.onSessionIdentified?.(identified);
    },
  };

  try {
    const { sessionId: nextSessionId, reply } = await runAppServerTurn({
      provider: 'meta',
      binPath: findCodexBin(),
      cwd,
      sessionId,
      prompt,
      systemPrompt: metaDeveloperInstructions(selectedModel, systemPrompt),
      model: selectedModel,
      reasoning,
      timeoutMs: META_EXEC_TIMEOUT_MS,
      onDelta,
      onEvent,
      onApproval,
      permissionMode,
      onProviderTurnStarted: () => { providerTurnStarted = true; },
      control: claimControl,
      signal,
      codexHome: META_CODEX_HOME,
      env: { ...runtime.env, ...tradingSkillEnvironment(prompt) },
      blockedEnvKeys: metaApiSecretEnvKeys(),
      extraConfig: [...runtime.config, ...(codexTurnBrowserConfig(providerBrowserAccess) || []), ...codexTradingSkillConfig(prompt)],
      ...codexHarnessCapabilities({
        provider: 'meta',
        cwd,
        prompt,
        sessionId,
        approvalTurnId,
        computerControl,
        obsidian,
        crm,
        concierge,
        cortexBuilder,
        cortexContext,
        appMcps,
        permissionMode,
      }),
    });
    reader.invalidate();
    return {
      slug: cwdToSlug(cwd),
      sessionId: nextSessionId,
      reply,
      model: normalizeTurnModel(selectedModel),
    };
  } catch (error) {
    if (claimedSessionId && providerTurnStarted) {
      settleCodexHarnessUnfinishedTurn(claimedSessionId, {
        provider: 'meta',
        invalidate: reader.invalidate,
        findRollout: reader.findRollout,
      });
    }
    throw error;
  } finally {
    if (claimedSessionId) releaseCodexHarnessTurn('meta', claimedSessionId);
    reader.invalidate();
  }
}

/**
 * Which `meta` backend will serve a turn. Mirrors `runMetaTurn` routing so
 * session routes can render the matching capability context before the turn
 * starts: an existing Muse Code projection always stays on Muse, an existing
 * API rollout stays on the API transport, and a brand-new turn follows the
 * user's access-mode preference.
 */
export function metaTurnUsesMuseCode(sessionId?: string | null): boolean {
  const projection = sessionId ? reader.findRollout(sessionId) : null;
  if (projection) return isMuseCodeProjection(projection.filePath);
  return !sessionId && metaAccessMode() === 'subscription';
}

/**
 * Codex app-server remains the transport harness for Meta. Its built-in
 * instructions can otherwise cause an upstream Muse response to describe
 * itself as Codex, which is misleading even though the request is correctly
 * routed to Meta. Keep this in the native developer-instruction channel so it
 * applies before a user prompt and remains stable across resumed turns.
 */
export function metaDeveloperInstructions(model: string, hostInstructions?: string): string {
  return [
    `You are Cortex's Meta assistant, serving the selected Muse model \`${model}\`.`,
    'Do not claim to be Codex, ChatGPT, OpenAI, GPT, or another provider. If asked about your model, identify the selected Meta Muse model accurately.',
    hostInstructions?.trim(),
  ].filter(Boolean).join('\n\n');
}

async function runMetaCompaction({ sessionId, signal }: CompactContextInput) {
  const rollout = reader.findRollout(sessionId);
  if (!rollout) throw Object.assign(new Error('This Meta chat could not be found.'), { status: 404 });
  if (isMuseCodeProjection(rollout.filePath)) {
    throw Object.assign(new Error('Use Muse Code to compact this subscription session.'), { status: 409, code: 'muse_compaction_unsupported' });
  }
  const runtime = await metaRuntime();
  const settings = loadSettings();
  const result = await runAppServerCompaction({
    provider: 'meta',
    binPath: findCodexBin(),
    cwd: rollout.cwd || path.join(os.homedir(), 'cortex-meta'),
    sessionId,
    model: settings.agentModelByProvider.meta,
    codexHome: META_CODEX_HOME,
    env: runtime.env,
    blockedEnvKeys: metaApiSecretEnvKeys(),
    extraConfig: runtime.config,
    signal,
  });
  reader.invalidate();
  return result;
}

async function runMetaGoalOperation(operation: Parameters<typeof runAppServerGoalOperation>[0]['operation']) {
  const rollout = reader.findRollout(operation.threadId);
  if (rollout && isMuseCodeProjection(rollout.filePath)) {
    if (operation.kind === 'get') return null;
    throw Object.assign(new Error('Cortex goals are not available for Muse Code subscription sessions yet.'), { status: 409, code: 'muse_goal_unsupported' });
  }
  const runtime = await metaRuntime();
  fs.mkdirSync(META_CODEX_HOME, { recursive: true, mode: 0o700 });
  return runAppServerGoalOperation({
    provider: 'meta',
    binPath: findCodexBin(),
    cwd: rollout?.cwd || DEFAULT_LOCAL_SESSION_CWD,
    operation,
    codexHome: META_CODEX_HOME,
    env: runtime.env,
    blockedEnvKeys: metaApiSecretEnvKeys(),
    extraConfig: runtime.config,
  });
}

export async function renameMetaSession(slug: string, sessionId: string, name: string): Promise<void> {
  const rollout = reader.findRollout(sessionId);
  if (!rollout || rollout.slug !== slug) throw Object.assign(new Error('Meta session not found.'), { status: 404 });
  if (isMuseCodeProjection(rollout.filePath)) {
    throw Object.assign(new Error('Rename this subscription session in Muse Code.'), { status: 409, code: 'muse_rename_unsupported' });
  }
  const runtime = await metaRuntime();
  fs.mkdirSync(META_CODEX_HOME, { recursive: true, mode: 0o700 });
  await runAppServerThreadNameOperation({
    provider: 'meta',
    binPath: findCodexBin(),
    cwd: rollout.cwd || DEFAULT_LOCAL_SESSION_CWD,
    threadId: sessionId,
    name,
    codexHome: META_CODEX_HOME,
    env: runtime.env,
    blockedEnvKeys: metaApiSecretEnvKeys(),
    extraConfig: runtime.config,
  });
  invalidateCodexThreadNames();
  reader.invalidate();
}

/** Revert a Meta (Codex harness) thread before the turn `selectTurn` picks. */
export async function revertMetaThread(
  sessionId: string,
  selectTurn: (turns: readonly AppServerThreadTurn[]) => string,
): Promise<void> {
  const rollout = reader.findRollout(sessionId);
  if (!rollout) throw Object.assign(new Error('This Meta chat could not be found.'), { status: 404 });
  if (isMuseCodeProjection(rollout.filePath)) {
    throw Object.assign(new Error('Rewind this subscription session in Muse Code.'), { status: 409, code: 'muse_rewind_unsupported' });
  }
  const runtime = await metaRuntime();
  try {
    await runAppServerThreadRevert({
      provider: 'meta',
      binPath: findCodexBin(),
      cwd: rollout.cwd || DEFAULT_LOCAL_SESSION_CWD,
      threadId: sessionId,
      selectTurn,
      codexHome: META_CODEX_HOME,
      env: runtime.env,
      blockedEnvKeys: metaApiSecretEnvKeys(),
      extraConfig: runtime.config,
    });
  } finally {
    reader.invalidate();
  }
}

/** App-server options for a Meta side chat fork; same isolated home and proxy as a turn. */
export async function metaSideChatAppServerOptions(sessionId: string): Promise<{
  codexHome: string;
  env: Record<string, string>;
  extraConfig: string[];
  blockedEnvKeys: readonly string[];
}> {
  const rollout = reader.findRollout(sessionId);
  if (rollout && isMuseCodeProjection(rollout.filePath)) {
    throw Object.assign(new Error('Side chats are not available for Muse Code subscription sessions.'), { status: 400, code: 'unsupported' });
  }
  const runtime = await metaRuntime();
  return { codexHome: META_CODEX_HOME, env: runtime.env, extraConfig: runtime.config, blockedEnvKeys: metaApiSecretEnvKeys() };
}

async function metaRuntime(): Promise<{ config: string[]; env: Record<string, string> }> {
  if (!metaModelApiFeatureEnabled()) {
    throw Object.assign(new Error('Meta has not been turned on for this Cortex app yet. Ask the person who set up Cortex to enable it, then restart Cortex.'), {
      status: 403,
      code: 'meta_disabled',
    });
  }
  if (!readMetaApiCredential()) {
    throw Object.assign(new Error('Add your Meta API key in the Meta setup screen, then try again.'), { status: 400, code: 'meta_key_required' });
  }
  const proxy = await ensureMetaCredentialProxy();
  const modelCatalogPath = ensureMetaAppServerModelCatalog();
  return {
    env: { CORTEX_META_PROXY_TOKEN: proxy.capability },
    config: metaAppServerConfig(proxy.origin, modelCatalogPath),
  };
}

/**
 * App-server otherwise falls back to the bundled Codex model metadata for an
 * unknown third-party model id. That fallback is currently much smaller than
 * Muse's advertised window and causes premature automatic compaction.
 */
export function metaAppServerConfig(proxyOrigin: string, modelCatalogPath = META_MODEL_CATALOG_PATH): string[] {
  return [
    'model_provider="meta"',
    `model_context_window=${META_MODEL_CONTEXT_WINDOW}`,
    `model_catalog_json=${JSON.stringify(modelCatalogPath)}`,
    'model_providers.meta.name="Meta Model API"',
    `model_providers.meta.base_url=${JSON.stringify(`${proxyOrigin}/v1`)}`,
    'model_providers.meta.env_key="CORTEX_META_PROXY_TOKEN"',
    'model_providers.meta.wire_api="responses"',
    'model_providers.meta.requires_openai_auth=false',
    // The app-server needs the capability to call the fixed loopback proxy,
    // but model-launched shells and their snapshots must never inherit it.
    'shell_environment_policy.exclude=["CORTEX_META_PROXY_TOKEN"]',
  ];
}

/**
 * Codex's standalone config value alone does not replace the bundled model
 * entry selected for a third-party model id. Give every supported Muse id an
 * explicit model record so both new and resumed rollouts use the real window.
 */
export function ensureMetaAppServerModelCatalog(): string {
  fs.mkdirSync(META_MODEL_API_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(META_MODEL_API_DIR, 0o700); } catch { /* best effort on non-POSIX filesystems */ }
  const content = `${JSON.stringify(metaAppServerModelCatalog(), null, 2)}\n`;
  let current = '';
  try { current = fs.readFileSync(META_MODEL_CATALOG_PATH, 'utf8'); } catch { /* create below */ }
  let replace = current !== content;
  try {
    const stat = fs.lstatSync(META_MODEL_CATALOG_PATH);
    if (!stat.isFile() || stat.isSymbolicLink()) replace = true;
  } catch { /* absent file is created below */ }
  if (replace) {
    const temp = path.join(META_MODEL_API_DIR, `.model-catalog.${process.pid}.${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try { fs.chmodSync(temp, 0o600); } catch { /* best effort on non-POSIX filesystems */ }
      fs.renameSync(temp, META_MODEL_CATALOG_PATH);
    } finally {
      try { fs.unlinkSync(temp); } catch { /* rename already consumed it */ }
    }
  }
  try { fs.chmodSync(META_MODEL_CATALOG_PATH, 0o600); } catch { /* best effort on non-POSIX filesystems */ }
  return META_MODEL_CATALOG_PATH;
}

export function metaAppServerModelCatalog() {
  const models = [
    ['muse-spark-1.3', 'Muse Spark 1.3', 'Meta’s latest Muse model for coding and agentic work.'],
    ['muse-spark-1.3-contributor', 'Muse Spark 1.3 Contributor', 'Lower price and rate limited; prompts and replies may be used to train and improve Meta’s AI.'],
    ['muse-spark-1.2', 'Muse Spark 1.2', 'A strong default for coding, debugging, and working across a large project.'],
    ['muse-spark-1.2-contributor', 'Muse Spark 1.2 Contributor', 'Lower price and rate limited; what you send and the model’s replies are used to train and improve Meta’s AI.'],
    ['muse-spark-1.1', 'Muse Spark 1.1', 'Built for coding, computer use, and longer multi-step tasks.'],
  ] as const;
  return {
    models: models.map(([slug, displayName, description], priority) => ({
      slug,
      display_name: displayName,
      description,
      base_instructions: `You are Cortex's Meta assistant, serving ${displayName}. Identify yourself as the selected Meta Muse model, never as Codex, ChatGPT, OpenAI, or GPT.`,
      default_reasoning_level: 'medium',
      supported_reasoning_levels: [
        { effort: 'low', description: 'Faster responses with lighter reasoning' },
        { effort: 'medium', description: 'Balanced speed and reasoning' },
        { effort: 'high', description: 'Deeper reasoning for complex work' },
        { effort: 'xhigh', description: 'Maximum reasoning for the hardest work' },
        ...(slug.startsWith('muse-spark-1.3') ? [{ effort: 'max', description: 'Maximum reasoning for Muse Spark 1.3' }] : []),
      ],
      shell_type: 'shell_command',
      visibility: 'list',
      supported_in_api: true,
      priority: priority + 1,
      context_window: META_MODEL_CONTEXT_WINDOW,
      max_context_window: META_MODEL_CONTEXT_WINDOW,
      // Codex models normally reserve five percent and report that reduced
      // value in rollouts. Muse's catalog already states its usable 1M window.
      effective_context_window_percent: 100,
      input_modalities: ['text', 'image'],
      supports_parallel_tool_calls: true,
      support_verbosity: true,
      default_verbosity: 'low',
      default_reasoning_summary: 'none',
      truncation_policy: { mode: 'tokens', limit: 10_000 },
      experimental_supported_tools: [],
      // Meta rejects Responses `custom` tools, including freeform apply_patch.
      // Codex 0.147 cannot deserialize the standard function variant from a
      // model catalog, so omit the dedicated tool; exec_command remains the
      // compatible editing path for Muse turns.
      apply_patch_tool_type: null,
      // Muse accepts direct Responses function/namespace tools but rejects the
      // Codex code-mode `custom` exec tool. Null keeps app-server on its normal
      // function-tool surface while retaining shell and MCP capabilities.
      tool_mode: null,
      // Meta's web_search tool rejects search_content_types, which Codex adds
      // for the text_and_image variant. The text variant emits the accepted
      // { type: "web_search", external_web_access: true } schema.
      web_search_tool_type: 'text',
      // Codex's deferred tool_search schema is not strict enough for Meta: its
      // required array omits optional-looking properties such as `limit`.
      // Keep MCP/function tools direct instead of advertising tool_search.
      supports_search_tool: false,
      // Responses Lite is an internal Codex/ChatGPT transport that serializes
      // client tools as an `input.type = "additional_tools"` item. Meta exposes
      // the standard Responses API instead, so keep its tool declarations in
      // the top-level `tools` field that the upstream endpoint accepts.
      use_responses_lite: false,
      supports_image_detail_original: true,
      include_skills_usage_instructions: false,
      include_plugin_usage_instructions: true,
      include_apps_usage_instructions: true,
      // Do not opt a third-party Responses endpoint into Codex's internal
      // collaboration-v2 transport. Normal direct tools remain available.
      multi_agent_version: null,
    })),
  };
}

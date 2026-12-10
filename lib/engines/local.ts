import fs from 'fs';
import { codexTradingSkillConfig, tradingSkillEnvironment } from '@/lib/trading-skill-activation';
import os from 'os';
import path from 'path';
import { AI_TRADER_PRODUCT_ID, REPORT_WEB_PRODUCT_ID, W3I_HEDGE_FUND_PRODUCT_ID } from '@/lib/appstore';
import { aiTraderMcpSpawnSpec } from '@/lib/ai-trader-mcp';
import { w3iHedgeFundMcpSpawnSpec } from '@/lib/w3i-hedge-fund-mcp';
import { sweetWalletDashboardMcpSpawnSpec } from '@/lib/sweet-wallet-dashboard-mcp';
import { reportWebMcpSpawnSpec } from '@/lib/report-web-mcp';
import { installedAppMcpSpecs } from '@/lib/appstore/engine/mcp';
import { crmMcpSpawnSpec } from '@/lib/comp-crm/mcp';
import { localConciergeMcpSpawnSpec } from '@/lib/local-concierge/mcp';
import { computerControlSpawnSpec } from '@/lib/computer-control';
import { cortexBuilderMcpSpawnSpec } from '@/lib/cortex-builder-mcp';
import { cortexContextMcpSpawnSpec } from '@/lib/cortex-context-mcp';
import { cortexMcpSpawnSpec } from '@/lib/cortex-mcp';
import { createCodexRolloutReader } from '@/lib/engines/codex';
import { startLocalLlmAdapter } from '@/lib/local-llm-adapter';
import { pickLocalChatModel, probeLocalEndpoint } from '@/lib/local-llm';
import { nativeAutomationMcpSpawnSpec } from '@/lib/native-automation-mcp';
import { LOCAL_CODEX_HOME, LOCAL_CODEX_SESSIONS_DIR, findCodexBin } from '@/lib/paths';
import { loadSettings, saveSettings } from '@/lib/settings';
import { cwdToSlug } from '@/lib/sessions';
import { normalizeTurnModel } from '@/lib/turn-model';
import type { CompactContextInput, Engine, EngineGoal, EngineGoalStatus, RunTurnInput, RunTurnResult } from './types';
import { runAppServerCompaction, runAppServerGoalOperation, runAppServerTurn } from './codex-app-server';

const LOCAL_EXEC_TIMEOUT_MS = Number(process.env.LOCAL_LLM_EXEC_TIMEOUT_MS || process.env.CODEX_EXEC_TIMEOUT_MS || 0);
const reader = createCodexRolloutReader(LOCAL_CODEX_SESSIONS_DIR, 'local');
export const localSessionDirectory = reader.getSessionDirectory;
export const localSessionPageSource = reader.getSessionPageSource;
export const localSessionPageLifecycle = reader.reconcilePageLifecycle;
export const localCachedSessionSummary = reader.getCachedSessionSummary;

export const localEngine: Engine = {
  kind: 'local',
  listProjects: reader.listProjects,
  getProjectDirectory: reader.getProjectDirectory,
  readSession: reader.readSession,
  runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    return runLocalTurn(input);
  },
  getContextStatus({ slug, sessionId }: { slug: string; sessionId: string }) {
    return reader.getContextStatus(slug, sessionId);
  },
  compactContext(input: CompactContextInput) {
    return runLocalCompaction(input);
  },
  getGoal(sessionId: string): Promise<EngineGoal | null> {
    return runLocalGoalOperation({ kind: 'get', threadId: sessionId });
  },
  setGoal(sessionId: string, objective: string, status: EngineGoalStatus = 'active'): Promise<EngineGoal> {
    return runLocalGoalOperation({ kind: 'set', threadId: sessionId, objective, status }).then((goal) => {
      if (!goal) throw Object.assign(new Error('Local Codex harness did not return a goal after setting it'), { status: 502 });
      return goal;
    });
  },
  updateGoalStatus(sessionId: string, status: EngineGoalStatus): Promise<EngineGoal | null> {
    return runLocalGoalOperation({ kind: 'status', threadId: sessionId, status });
  },
  async clearGoal(sessionId: string): Promise<void> {
    await runLocalGoalOperation({ kind: 'clear', threadId: sessionId });
  },
  getSessionFilePath: reader.getSessionFilePath,
  getSessionExportFilePath: reader.getSessionExportFilePath,
  getSessionArtifactPaths: reader.getSessionArtifactPaths,
  deleteSession: reader.deleteSession,
};

async function runLocalGoalOperation(operation: Parameters<typeof runAppServerGoalOperation>[0]['operation']) {
  const rollout = reader.findRollout(operation.threadId);
  fs.mkdirSync(LOCAL_CODEX_HOME, { recursive: true });
  return runAppServerGoalOperation({
    binPath: findCodexBin(),
    cwd: rollout?.cwd || os.homedir(),
    operation,
    codexHome: LOCAL_CODEX_HOME,
  });
}

async function runLocalCompaction({ sessionId, signal }: CompactContextInput) {
  const settings = loadSettings();
  const local = settings.localLlm;
  if (!local.baseUrl) {
    throw Object.assign(new Error('Local LLM endpoint is not configured. Open Local setup and enter a base URL.'), { status: 400 });
  }
  const probe = await probeLocalEndpoint({ baseUrl: local.baseUrl, apiKey: local.apiKey, timeoutMs: 2_000 });
  if (!probe.reachable) {
    throw Object.assign(new Error(probe.error || `Local LLM endpoint is not reachable: ${local.baseUrl}`), { status: 503 });
  }
  const selectedModel = pickLocalChatModel(
    probe.models.length ? probe.models : local.cachedModels,
    settings.agentModelByProvider.local,
  );
  if (!selectedModel) {
    throw Object.assign(new Error('Local LLM endpoint has no chat model. Install a local chat model in Local setup.'), { status: 400 });
  }
  const rollout = reader.findRollout(sessionId);
  const cwd = rollout?.cwd || path.join(os.homedir(), 'cortex-local');
  fs.mkdirSync(LOCAL_CODEX_HOME, { recursive: true });
  const adapter = await startLocalLlmAdapter({
    settings: { ...local, cachedModels: probe.models.length ? probe.models : local.cachedModels },
    model: selectedModel,
  });
  try {
    const result = await runAppServerCompaction({
      binPath: findCodexBin(),
      cwd,
      sessionId,
      model: selectedModel,
      signal,
      codexHome: LOCAL_CODEX_HOME,
      env: local.apiKey ? { LOCAL_LLM_API_KEY: local.apiKey } : undefined,
      extraConfig: localCodexConfig(adapter.baseUrl, local.label),
    });
    reader.invalidate();
    return result;
  } finally {
    await adapter.close();
  }
}

async function runLocalTurn({
  sessionId,
  prompt,
  systemPrompt,
  cwd: inputCwd,
  model,
  onDelta,
  onEvent,
  onApproval,
  permissionMode,
  approvalTurnId,
  computerControl,
  computerControlCuaMutation,
  sessionIdentity,
  appMcps,
  crm,
  concierge,
  cortexBuilder,
  cortexContext,
  control,
  signal,
}: RunTurnInput): Promise<RunTurnResult> {
  const settings = loadSettings();
  const local = settings.localLlm;
  if (!local.baseUrl) {
    throw Object.assign(new Error('Local LLM endpoint is not configured. Open Local setup and enter a base URL.'), { status: 400 });
  }

  const probe = await probeLocalEndpoint({
    baseUrl: local.baseUrl,
    apiKey: local.apiKey,
    timeoutMs: 2_000,
  });
  if (!probe.reachable) {
    throw Object.assign(
      new Error(probe.error || `Local LLM endpoint is not reachable: ${local.baseUrl}`),
      { status: 503 },
    );
  }
  if (probe.models.length) {
    const refreshed = loadSettings();
    refreshed.localLlm = {
      ...refreshed.localLlm,
      cachedModels: probe.models,
      label: refreshed.localLlm.label || probe.label,
      lastCheckedAt: Date.now(),
    };
    saveSettings(refreshed);
  }

  const selectedModel = pickLocalChatModel(
    probe.models.length ? probe.models : local.cachedModels,
    model || settings.agentModelByProvider.local,
  );
  if (!selectedModel) {
    throw Object.assign(new Error('Local LLM endpoint has no chat model. Install a local chat model in Local setup.'), { status: 400 });
  }

  const existing = sessionId ? reader.findRollout(sessionId) : null;
  const cwd = inputCwd || existing?.cwd || path.join(os.homedir(), 'cortex-local');
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(LOCAL_CODEX_HOME, { recursive: true });

  const adapter = await startLocalLlmAdapter({
    settings: { ...local, cachedModels: probe.models.length ? probe.models : local.cachedModels },
    model: selectedModel,
  });
  try {
    const { sessionId: nextSessionId, reply } = await runAppServerTurn({
      binPath: findCodexBin(),
      cwd,
      sessionId,
      prompt,
      systemPrompt,
      model: selectedModel,
      timeoutMs: LOCAL_EXEC_TIMEOUT_MS,
      onDelta,
      onEvent,
      onApproval,
      permissionMode,
      control,
      signal,
      codexHome: LOCAL_CODEX_HOME,
      env: { ...(local.apiKey ? { LOCAL_LLM_API_KEY: local.apiKey } : {}), ...tradingSkillEnvironment(prompt) },
      extraConfig: [...localCodexConfig(adapter.baseUrl, local.label), ...codexTradingSkillConfig(prompt)],
      computerControl: computerControl
        ? computerControlSpawnSpec(sessionId || approvalTurnId || 'new-local-session', sessionIdentity, { enableCuaMutation: computerControlCuaMutation })
        : null,
      crm: crmMcpSpawnSpec(crm),
      concierge: localConciergeMcpSpawnSpec(concierge),
      aiTrader: settings.installedProducts[AI_TRADER_PRODUCT_ID] === true
        ? aiTraderMcpSpawnSpec(prompt)
        : null,
      w3iHedgeFund: settings.installedProducts[W3I_HEDGE_FUND_PRODUCT_ID] === true
        ? w3iHedgeFundMcpSpawnSpec()
        : null,
      sweetWalletDashboard: sweetWalletDashboardMcpSpawnSpec(),
      reportWeb: settings.installedProducts[REPORT_WEB_PRODUCT_ID] === true
        ? reportWebMcpSpawnSpec()
        : null,
      appMcps: installedAppMcpSpecs({ provider: 'local', enabledAppIds: appMcps, permissionMode, chromeDevToolsTarget: cortexContext?.chromeDevToolsTarget, sessionIdentity, origin: cortexContext?.origin, approvalTurnId }),
      cortexBuilder: cortexBuilder ? cortexBuilderMcpSpawnSpec() : null,
      cortexContext: cortexContext ? cortexContextMcpSpawnSpec(cortexContext) : null,
      cortex: cortexContext ? cortexMcpSpawnSpec(cortexContext) : null,
      nativeAutomation: nativeAutomationMcpSpawnSpec({
        provider: 'local',
        cwd,
        slug: cwdToSlug(cwd),
        sessionId,
        model: selectedModel,
      }),
    });
    reader.invalidate();
    return {
      slug: cwdToSlug(cwd),
      sessionId: nextSessionId,
      reply,
      model: normalizeTurnModel(selectedModel),
    };
  } finally {
    await adapter.close();
  }
}

function localCodexConfig(adapterBaseUrl: string, label?: string): string[] {
  return [
    'model_provider="local"',
    `model_providers.local.name=${JSON.stringify(label || 'Local LLM')}`,
    `model_providers.local.base_url=${JSON.stringify(adapterBaseUrl)}`,
    'model_providers.local.wire_api="responses"',
    'model_providers.local.requires_openai_auth=false',
  ];
}

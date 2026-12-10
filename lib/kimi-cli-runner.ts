import fs from 'fs';
import os from 'os';
import path from 'path';
import { AI_TRADER_PRODUCT_ID, REPORT_WEB_PRODUCT_ID, W3I_HEDGE_FUND_PRODUCT_ID } from './appstore';
import { aiTraderMcpSpawnSpec } from './ai-trader-mcp';
import { w3iHedgeFundMcpSpawnSpec } from './w3i-hedge-fund-mcp';
import { sweetWalletDashboardMcpSpawnSpec } from './sweet-wallet-dashboard-mcp';
import { reportWebMcpSpawnSpec } from './report-web-mcp';
import { installedAppMcpSpecs } from './appstore/engine/mcp';
import { crmMcpSpawnSpec } from './comp-crm/mcp';
import { LOCAL_CONCIERGE_MCP_NAME, localConciergeMcpSpawnSpec } from './local-concierge/mcp';
import { computerControlSpawnSpec } from './computer-control';
import { cortexBuilderMcpSpawnSpec } from './cortex-builder-mcp';
import { cortexContextMcpSpawnSpec } from './cortex-context-mcp';
import { cortexMcpSpawnSpec } from './cortex-mcp';
import type { RunTurnInput, RunTurnResult } from './engines/types';
import {
  ensureKimiReady,
  recordKimiAvailableModels,
} from './kimi-cli-auth';
import {
  runKimiAcpTurn,
  type KimiAcpStdioMcpServer,
} from './kimi-acp-runner';
import {
  cwdForKimiSession,
  invalidateKimiCaches,
  readKimiPlan,
} from './kimi-store';
import { findKimiBin } from './paths';
import { cwdToSlug } from './sessions';
import { loadSettings } from './settings';
import { normalizeTurnModel } from './turn-model';

export async function runKimiTurn(input: RunTurnInput): Promise<RunTurnResult> {
  await ensureKimiReady();

  const resumeId = input.sessionId?.trim() || null;
  const requestedCwd = input.cwd || (resumeId ? cwdForKimiSession(resumeId) : null) || path.join(os.homedir(), 'cortex-kimi');
  fs.mkdirSync(requestedCwd, { recursive: true });
  let cwd = requestedCwd;
  try { cwd = fs.realpathSync.native(requestedCwd); } catch { /* use requested path */ }

  const sessionScopeId = resumeId || input.approvalTurnId || 'new-kimi-session';
  const computerSpec = input.computerControl
    ? computerControlSpawnSpec(sessionScopeId, input.sessionIdentity, { enableCuaMutation: input.computerControlCuaMutation })
    : null;
  const aiTraderSpec = loadSettings().installedProducts[AI_TRADER_PRODUCT_ID] === true
    ? aiTraderMcpSpawnSpec(input.prompt)
    : null;
  const w3iHedgeFundSpec = loadSettings().installedProducts[W3I_HEDGE_FUND_PRODUCT_ID] === true
    ? w3iHedgeFundMcpSpawnSpec()
    : null;
  const sweetWalletDashboardSpec = sweetWalletDashboardMcpSpawnSpec();
  const reportWebSpec = loadSettings().installedProducts[REPORT_WEB_PRODUCT_ID] === true
    ? reportWebMcpSpawnSpec()
    : null;
  const appMcpSpecs = installedAppMcpSpecs({ provider: 'kimi', enabledAppIds: input.appMcps, permissionMode: input.permissionMode, chromeDevToolsTarget: input.cortexContext?.chromeDevToolsTarget, sessionIdentity: input.sessionIdentity, origin: input.cortexContext?.origin, approvalTurnId: input.approvalTurnId });
  const crmSpec = crmMcpSpawnSpec(input.crm);
  const conciergeSpec = localConciergeMcpSpawnSpec(input.concierge);
  const cortexBuilderSpec = input.cortexBuilder ? cortexBuilderMcpSpawnSpec() : null;
  const cortexContextSpec = input.cortexContext ? cortexContextMcpSpawnSpec(input.cortexContext) : null;
  const cortexSpec = input.cortexContext ? cortexMcpSpawnSpec(input.cortexContext) : null;
  const mcpServers: KimiAcpStdioMcpServer[] = [
    ...(computerSpec ? [stdioMcpServer('computer_control', computerSpec)] : []),
    ...(aiTraderSpec ? [stdioMcpServer('ai_trader', aiTraderSpec)] : []),
    ...(w3iHedgeFundSpec ? [stdioMcpServer('w3i_hedge_fund', w3iHedgeFundSpec)] : []),
    ...(sweetWalletDashboardSpec ? [stdioMcpServer('sweet_wallet_dashboard', sweetWalletDashboardSpec)] : []),
    ...(reportWebSpec ? [stdioMcpServer('web3_accountant', reportWebSpec)] : []),
    ...(crmSpec ? [stdioMcpServer('crm', crmSpec)] : []),
    ...(conciergeSpec ? [stdioMcpServer(LOCAL_CONCIERGE_MCP_NAME, conciergeSpec)] : []),
    ...(cortexBuilderSpec ? [stdioMcpServer('cortex_builder', cortexBuilderSpec)] : []),
    ...(cortexContextSpec ? [stdioMcpServer('cortex_context', cortexContextSpec)] : []),
    ...(cortexSpec ? [stdioMcpServer('cortex', cortexSpec)] : []),
    ...appMcpSpecs.map((spec) => stdioMcpServer(spec.name, spec)),
  ];

  const result = await runKimiAcpTurn({
    binPath: findKimiBin(),
    cwd,
    sessionId: resumeId || undefined,
    prompt: input.prompt,
    systemPrompt: input.systemPrompt,
    model: input.model,
    reasoning: input.reasoning,
    permissionMode: input.permissionMode,
    onDelta: input.onDelta,
    onEvent: input.onEvent,
    onApproval: input.onApproval,
    control: input.control,
    signal: input.signal,
    mcpServers,
  });
  recordKimiAvailableModels(result.availableModels, result.currentModelId);
  invalidateKimiCaches();
  const planReply = input.permissionMode === 'plan' ? readKimiPlan(result.sessionId) : '';
  return {
    slug: cwdToSlug(cwd),
    sessionId: result.sessionId,
    reply: planReply || result.reply,
    model: normalizeTurnModel(result.model || input.model),
  };
}

function stdioMcpServer(
  name: string,
  spec: { nodeBin: string; serverPath: string; args?: string[]; env: Record<string, string> },
): KimiAcpStdioMcpServer {
  return {
    name,
    command: spec.nodeBin,
    args: spec.args ?? [spec.serverPath],
    env: spec.env,
  };
}

import crypto from 'crypto';
import { AI_TRADER_PRODUCT_ID, OPENBOT_PRODUCT_ID, OPENMONTAGE_PRODUCT_ID, POSTIZ_PRODUCT_ID, REPORT_WEB_PRODUCT_ID, SKOOL_PRODUCT_ID, W3I_HEDGE_FUND_PRODUCT_ID } from '@/lib/appstore';
import { aiTraderMcpSpawnSpec } from '@/lib/ai-trader-mcp';
import { w3iHedgeFundMcpSpawnSpec } from '@/lib/w3i-hedge-fund-mcp';
import { sweetWalletDashboardMcpSpawnSpec } from '@/lib/sweet-wallet-dashboard-mcp';
import { reportWebMcpSpawnSpec } from '@/lib/report-web-mcp';
import { crmMcpSpawnSpec } from '@/lib/comp-crm/mcp';
import { computerControlSpawnSpec } from '@/lib/computer-control';
import { cortexBuilderMcpSpawnSpec } from '@/lib/cortex-builder-mcp';
import { cortexContextMcpSpawnSpec } from '@/lib/cortex-context-mcp';
import { cortexMcpSpawnSpec } from '@/lib/cortex-mcp';
import { localConciergeMcpSpawnSpec } from '@/lib/local-concierge/mcp';
import { cortexAppToolsForProvider, createCodexAppToolHandler } from '@/lib/codex-app-tools';
import { obsidianSkillsSpec } from '@/lib/obsidian-skills';
import { openmontageMcpSpawnSpec } from '@/lib/openmontage-mcp';
import { postizMcpSpawnSpec } from '@/lib/postiz-mcp';
import { openbotMcpSpawnSpec } from '@/lib/openbot-mcp';
import { skoolMcpSpawnSpec } from '@/lib/skool-mcp';
import { installedAppMcpSpecs } from '@/lib/appstore/engine/mcp';
import { nativeAutomationMcpSpawnSpec } from '@/lib/native-automation-mcp';
import { LOCAL_CONCIERGE_PROVIDER_TOOLS } from '@/lib/local-concierge/mcp-authorization';
import { cwdToSlug } from '@/lib/sessions';
import { loadSettings } from '@/lib/settings';
import type { AppServerTurnInput } from '@/lib/engines/codex-app-server';
import type { RunTurnInput } from '@/lib/engines/types';
import type { CodexHarnessProvider } from '@/lib/codex-harness-provider';
import { codexAppApprovalReference, type CodexLeaseHandle } from '@/lib/codex-session-leases';
import { logAction } from './action-log';

/**
 * The host-owned tool/MCP attachment point for every Codex app-server harness.
 * `codex` and `meta` share this protocol while retaining separate credentials
 * and homes. One bundle prevents an accidental product-capability drift.
 */
type HarnessTurnInput = Pick<
  RunTurnInput,
  | 'prompt'
  | 'sessionId'
  | 'approvalTurnId'
  | 'computerControl'
  | 'computerControlCuaMutation'
  | 'sessionIdentity'
  | 'obsidian'
  | 'appMcps'
  | 'permissionMode'
  | 'crm'
  | 'concierge'
  | 'cortexBuilder'
  | 'cortexContext'
>;

type HarnessCapabilities = Pick<
  AppServerTurnInput,
  | 'dynamicTools'
  | 'onDynamicToolCall'
  | 'computerControl'
  | 'obsidian'
  | 'crm'
  | 'concierge'
  | 'openmontage'
  | 'aiTrader'
  | 'w3iHedgeFund'
  | 'sweetWalletDashboard'
  | 'reportWeb'
  | 'cortexBuilder'
  | 'cortexContext'
  | 'cortex'
  | 'postiz'
  | 'openbot'
  | 'skool'
  | 'appMcps'
  | 'nativeAutomation'
>;

const LOCAL_CONCIERGE_DYNAMIC_TOOL_NAMESPACE = {
  codex: 'codex_app',
  meta: 'cortex_app',
} as const;

const localConciergeIdentifier = {
  type: 'string',
  minLength: 1,
  maxLength: 128,
};

/**
 * Codex app-server starts configured MCP children asynchronously and its
 * model-facing tool search does not expose those tools reliably. Fresh
 * Codex/Meta threads therefore receive the same narrow Concierge verbs as
 * host dynamic tools. The handler still crosses the existing owner route, so
 * this is an alternate transport, not a second authority implementation.
 */
function localConciergeDynamicTools(provider: CodexHarnessProvider): Array<Record<string, unknown>> {
  const namespace = LOCAL_CONCIERGE_DYNAMIC_TOOL_NAMESPACE[provider];
  const objectSchema = (properties: Record<string, unknown>, required: string[] = []) => ({
    type: 'object',
    additionalProperties: false,
    properties,
    ...(required.length ? { required } : {}),
  });
  const campaignId = { campaignId: localConciergeIdentifier };
  return [{
    type: 'namespace',
    name: namespace,
    description: 'Bounded Local Concierge calling and campaign tools provided by Cortex.',
    tools: [
      {
        type: 'function',
        name: 'call_direct_number_from_user_message',
        description: 'Schedule the one exact E.164 call target already parsed from the current user message. Accepts no arguments; the host owns the target and purpose.',
        inputSchema: objectSchema({}),
      },
      {
        type: 'function',
        name: 'create_campaign',
        description: 'Create a bounded hotel or restaurant campaign draft. The host validates the complete campaign specification.',
        inputSchema: objectSchema({ spec: { type: 'object' } }, ['spec']),
      },
      {
        type: 'function',
        name: 'get_campaign',
        description: 'Read a granted campaign snapshot.',
        inputSchema: objectSchema(campaignId, ['campaignId']),
      },
      {
        type: 'function',
        name: 'search_candidates',
        description: 'Search public candidates for a granted campaign.',
        inputSchema: objectSchema(campaignId, ['campaignId']),
      },
      {
        type: 'function',
        name: 'request_call_authority',
        description: 'Park the exact proposed call for user review.',
        inputSchema: objectSchema(campaignId, ['campaignId']),
      },
      {
        type: 'function',
        name: 'start_campaign',
        description: 'Start a campaign with the exact host-issued authority id.',
        inputSchema: objectSchema({ ...campaignId, authorityId: localConciergeIdentifier }, ['campaignId', 'authorityId']),
      },
      {
        type: 'function',
        name: 'get_commit_decision',
        description: 'Read a granted changed-terms decision.',
        inputSchema: objectSchema(campaignId, ['campaignId']),
      },
      {
        type: 'function',
        name: 'decide_commit',
        description: 'Request a decision for unchanged parked terms; later user evidence is still required.',
        inputSchema: objectSchema({
          ...campaignId,
          decisionId: localConciergeIdentifier,
          decision: { type: 'string', enum: ['approve', 'decline'] },
        }, ['campaignId', 'decisionId', 'decision']),
      },
      {
        type: 'function',
        name: 'stop_campaign',
        description: 'Idempotently stop a granted campaign.',
        inputSchema: objectSchema(campaignId, ['campaignId']),
      },
      {
        type: 'function',
        name: 'wait_for_campaign',
        description: 'Wait for bounded campaign progress or a terminal result. Pass only the campaign id and returned cursor; the host owns the wait duration.',
        inputSchema: objectSchema({
          ...campaignId,
          cursor: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        }, ['campaignId']),
      },
    ],
  }];
}

function dynamicToolsForTurn(
  provider: CodexHarnessProvider,
  concierge: RunTurnInput['concierge'],
): Array<Record<string, unknown>> {
  const base = cortexAppToolsForProvider(provider);
  if (!concierge) return base;
  const conciergeTools = localConciergeDynamicTools(provider)[0];
  const namespace = base.find((entry) => entry.name === conciergeTools.name);
  const namespaceTools = namespace?.tools;
  const conciergeNamespaceTools = conciergeTools.tools;
  if (!namespace || !Array.isArray(namespaceTools) || !Array.isArray(conciergeNamespaceTools)) return base;
  return base.map((entry) => entry === namespace
    ? { ...entry, tools: [...namespaceTools, ...conciergeNamespaceTools] }
    : entry);
}

function objectArguments(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Local Concierge tool arguments must be an object.');
  }
  return value as Record<string, unknown>;
}

async function callLocalConciergeDynamicTool(
  capability: NonNullable<RunTurnInput['concierge']>,
  call: Parameters<NonNullable<AppServerTurnInput['onDynamicToolCall']>>[0],
): Promise<unknown> {
  const tool = LOCAL_CONCIERGE_PROVIDER_TOOLS.find((name) => name === call.tool);
  if (!tool) throw new Error('Unsupported Local Concierge dynamic tool.');
  const args = tool === 'call_direct_number_from_user_message' ? {} : objectArguments(call.arguments);
  const requestId = `codex-${crypto.createHash('sha256').update(`${capability.turnId}:${call.callId}:${tool}`).digest('hex').slice(0, 48)}`;
  let response: Response;
  try {
    response = await fetch(`${capability.origin}/api/local-concierge/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-cortex-local-concierge-token': capability.token,
        'x-cortex-local-concierge-mcp-request-id': requestId,
      },
      body: JSON.stringify({ tool, arguments: args }),
    });
  } catch {
    throw new Error('The Local Concierge host bridge could not be reached.');
  }
  const payload = await response.json().catch(() => null) as { ok?: boolean; result?: unknown; error?: string } | null;
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || 'Local Concierge could not complete this request.');
  return payload.result;
}

function createCodexHarnessToolHandler(
  cwd: string,
  provider: CodexHarnessProvider,
  concierge: RunTurnInput['concierge'],
) {
  const automationHandler = createCodexAppToolHandler(cwd, provider);
  const namespace = LOCAL_CONCIERGE_DYNAMIC_TOOL_NAMESPACE[provider];
  return async (call: Parameters<NonNullable<AppServerTurnInput['onDynamicToolCall']>>[0]) => {
    if (concierge && call.namespace === namespace && LOCAL_CONCIERGE_PROVIDER_TOOLS.includes(call.tool as typeof LOCAL_CONCIERGE_PROVIDER_TOOLS[number])) {
      return callLocalConciergeDynamicTool(concierge, call);
    }
    return automationHandler(call);
  };
}

export function codexHarnessCapabilities(
  input: HarnessTurnInput & {
    provider: CodexHarnessProvider;
    cwd: string;
    /** A Codex session process's lease (lib/codex-session-leases): Cortex MCP
     * children resolve per-turn authority per call, so the spawn options stay
     * the same across the turns the process serves. */
    codexLease?: CodexLeaseHandle;
  },
): HarnessCapabilities {
  const settings = loadSettings();
  const lease = input.codexLease;
  const turnIdentity = input.sessionId || input.approvalTurnId || `new-${input.provider}-session`;
  const dynamicConcierge = !input.sessionId;
  const capabilities: HarnessCapabilities = {
    // App-server registers dynamic tools only on thread/start, so only a fresh
    // thread uses the synchronous host transport. An existing thread keeps MCP
    // transport whatever the message says: a turn never leaves its session.
    dynamicTools: dynamicConcierge ? dynamicToolsForTurn(input.provider, input.concierge) : undefined,
    onDynamicToolCall: dynamicConcierge ? createCodexHarnessToolHandler(input.cwd, input.provider, input.concierge) : undefined,
    nativeAutomation: input.sessionId ? nativeAutomationMcpSpawnSpec({
      provider: input.provider,
      cwd: input.cwd,
      slug: cwdToSlug(input.cwd),
      sessionId: input.sessionId,
    }) : null,
    computerControl: input.computerControl
      ? computerControlSpawnSpec(turnIdentity, input.sessionIdentity, {
        enableCuaMutation: input.computerControlCuaMutation,
      })
      : null,
    obsidian: input.obsidian ? obsidianSkillsSpec() : null,
    crm: crmMcpSpawnSpec(input.crm, lease?.scoped.crm),
    // Fresh Codex/Meta threads use the dynamic host transport above so the
    // model receives the tools synchronously. Resumed threads retain the
    // existing MCP transport for compatibility with provider state.
    concierge: dynamicConcierge ? null : localConciergeMcpSpawnSpec(input.concierge, lease?.scoped.concierge),
    openmontage: settings.installedProducts[OPENMONTAGE_PRODUCT_ID] === true
      ? openmontageMcpSpawnSpec()
      : null,
    aiTrader: settings.installedProducts[AI_TRADER_PRODUCT_ID] === true
      ? aiTraderMcpSpawnSpec(input.prompt)
      : null,
    w3iHedgeFund: settings.installedProducts[W3I_HEDGE_FUND_PRODUCT_ID] === true
      ? w3iHedgeFundMcpSpawnSpec()
      : null,
    sweetWalletDashboard: sweetWalletDashboardMcpSpawnSpec(),
    reportWeb: settings.installedProducts[REPORT_WEB_PRODUCT_ID] === true
      ? reportWebMcpSpawnSpec()
      : null,
    cortexBuilder: input.cortexBuilder ? cortexBuilderMcpSpawnSpec() : null,
    cortexContext: input.cortexContext
      ? cortexContextMcpSpawnSpec(lease ? { ...input.cortexContext, questionLease: lease.token } : input.cortexContext)
      : null,
    cortex: input.cortexContext
      ? cortexMcpSpawnSpec(lease ? { ...input.cortexContext, codexLease: lease.scoped.cortex } : input.cortexContext)
      : null,
    postiz: settings.installedProducts[POSTIZ_PRODUCT_ID] === true
      ? postizMcpSpawnSpec()
      : null,
    openbot: settings.installedProducts[OPENBOT_PRODUCT_ID] === true
      ? openbotMcpSpawnSpec()
      : null,
    skool: input.cortexContext && settings.installedProducts[SKOOL_PRODUCT_ID] === true
      ? skoolMcpSpawnSpec(input.cortexContext)
      : null,
    appMcps: installedAppMcpSpecs({ provider: input.provider, enabledAppIds: input.appMcps, permissionMode: input.permissionMode, chromeDevToolsTarget: input.cortexContext?.chromeDevToolsTarget, chromeDevToolsLeaseSeed: lease?.token, sessionIdentity: input.sessionIdentity, origin: input.cortexContext?.origin, approvalTurnId: lease && input.approvalTurnId ? codexAppApprovalReference(lease) : input.approvalTurnId, bindingIssuedAt: lease?.createdAt }),
  };
  logAction({
    source: 'host', provider: input.provider, sessionId: input.sessionId, action: 'turn.tools',
    why: input.concierge?.explicitCallConsent
      ? 'call tools offered: the message matched the phone-call wording check'
      : 'tools follow this chat\'s settings and installed apps',
    mcp: Object.entries(capabilities).flatMap(([name, spec]) => (
      name !== 'dynamicTools' && name !== 'onDynamicToolCall' && name !== 'appMcps' && spec ? [name] : []
    )),
    dynamicTools: !!capabilities.dynamicTools,
  });
  return capabilities;
}

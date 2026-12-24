import { startDebugTrace } from '@/lib/session-debug/store';
import { DESKDIVE_TOOL_NAMES } from '../computer-backend';
import { spawn, spawnSync, execFile, type ChildProcess } from 'child_process';
import path from 'path';
import { CODEX_HOME_DIR } from '@/lib/paths';
import { activeProviderApiKey } from '@/lib/provider-auth';
import { codexAiTraderMcpArgs, type AiTraderMcpSpawnSpec } from '@/lib/ai-trader-mcp';
import { codexW3iHedgeFundMcpArgs, type W3iHedgeFundMcpSpawnSpec } from '@/lib/w3i-hedge-fund-mcp';
import { codexSweetWalletDashboardMcpArgs, type SweetWalletDashboardMcpSpawnSpec } from '@/lib/sweet-wallet-dashboard-mcp';
import { codexReportWebMcpArgs, type ReportWebMcpSpawnSpec } from '@/lib/report-web-mcp';
import { uiRefFromToolResult } from '@/lib/mcp-ui';
import { codexAsyncQuestionPresentation } from '@/lib/session-transcripts/codex-parser';
import { isCodexComputerUseIdentity, runningComputerUsePresentation } from '@/lib/computer-use-presentation';
import { computerUsePreviewEnabled, materializeComputerUseResult } from '@/lib/computer-use-result';
import { codexCrmMcpArgs, type CrmMcpSpawnSpec } from '@/lib/comp-crm/mcp';
import {
  LOCAL_CONCIERGE_MCP_NAME,
  codexLocalConciergeMcpArgs,
  scrubLocalConciergeProviderEnvironment,
  type LocalConciergeMcpSpawnSpec,
} from '@/lib/local-concierge/mcp';
import { codexCortexBuilderMcpArgs, type CortexBuilderMcpSpawnSpec } from '@/lib/cortex-builder-mcp';
import { codexCortexContextMcpArgs, hasCortexContextQuestionRouting, type CortexContextMcpSpawnSpec } from '@/lib/cortex-context-mcp';
import { codexCortexMcpArgs, type CortexMcpSpawnSpec } from '@/lib/cortex-mcp';
import { OPENAI_COMPUTER_NOTIFY_DISABLE, OPENAI_COMPUTER_PLUGIN_DISABLES } from '@/lib/computer-backend';
import { codexComputerControlArgs, type ComputerControlSpawnSpec } from '@/lib/computer-control';
import {
  codexObsidianArgs,
  ensureObsidianSkillsInCodexHome,
  withObsidianGuidance,
  type ObsidianSkillsSpec,
} from '@/lib/obsidian-skills';
import { codexOpenmontageMcpArgs, type OpenMontageMcpSpawnSpec } from '@/lib/openmontage-mcp';
import { codexPostizMcpArgs, type PostizMcpSpawnSpec } from '@/lib/postiz-mcp';
import { codexOpenbotMcpArgs, type OpenbotMcpSpawnSpec } from '@/lib/openbot-mcp';
import { codexSkoolMcpArgs, type SkoolMcpSpawnSpec } from '@/lib/skool-mcp';
import { codexAppMcpArgs, type AppMcpSpec } from '@/lib/appstore/engine/mcp';
import { recordAppMcpFailure } from '@/lib/appstore/mcp-diagnostics';
import { reportAppMcpFailure } from '@/lib/appstore/app-reporting';
import { codexNativeAutomationMcpArgs, type NativeAutomationMcpSpawnSpec } from '@/lib/native-automation-mcp';
import { interruptErrorFromSignal } from '@/lib/interrupt-registry';
import { splitHiddenTurnContext } from '@/lib/browser-memory';
import { chatGptWebError } from '@/lib/chatgpt-web-app/errors';
import { isChatGptWebModel } from '@/lib/chatgpt-web-app/model-slug';
import { DOPAMINE_CODEX_PLUGIN_DISABLE } from '@/lib/trading-skill-activation';
import { humanizeToolJsonText } from './codex-text';
import { cortexDeveloperGuidance, needsCortexGuidanceInjection } from './codex-developer-guidance';
import {
  NETWORK_UNAVAILABLE_CODE,
  NETWORK_UNAVAILABLE_MESSAGE,
  isNetworkUnavailableMessage,
} from '@/lib/network/network-unavailable';
import { logAction } from '../action-log';
import { turnLimitCodeFromCodexInfo, turnLimitCodeFromMessage } from '../turn-limit/turn-limit';
import type {
  ApprovalCallbackOptions,
  ApprovalDecision,
  ApprovalRequest,
  CompactContextResult,
  ContextStatus,
  EngineGoal,
  EngineGoalStatus,
  FastModeTurnConfig,
  PermissionMode,
  ReasoningLevel,
  RunTurnControlCallbacks,
  TurnStreamEvent,
} from './types';
import { permissionModeSkipsApprovalRequests } from '@/lib/permission-mode';
import { providerPermissionPolicy } from '@/lib/provider-permission-policy';
import { commandApprovalSignature, normalizeApprovalPath } from '@/lib/approval-signature';
import { isTrustedInternalBrowserCurl } from '@/lib/internal-browser-trust';
import { scrubMetaApiSecrets } from '@/lib/meta-model-api/config';
import { visualizeGuidanceEnabled, withVisualizeGuidance } from '@/lib/visualize/guidance';
import { codexHarnessProviderLabel, type CodexHarnessProvider } from '@/lib/codex-harness-provider';
import { connectDaemonProcess, type DaemonProcessAdapter } from '@/lib/codex-remote-control/daemon-socket';
import { daemonOwnsCodexThread, daemonSocketPath, readRemoteControlEnabled } from '@/lib/codex-remote-control/manager';
import { trackLiveCodexThread } from './codex-live-threads';
import { publishLiveQuotaObservation } from '@/lib/usage/live-quota-ingest';
import { parseCodexAppServerRateLimits } from '@/lib/usage/quota-windows';
import { releaseCodexSessionLeaseProcess, retainCodexSessionLease } from '@/lib/codex-session-leases';
import {
  borrowHeldCodexThread,
  holdCodexThread,
  releaseAllHeldCodexThreads,
  takeHeldCodexThread,
  yieldHeldCodexThreadIfIdle,
} from './codex-held-threads';
import { requestPeerReleaseOfCodexThread } from './codex-held-thread-peers';
import { startCodexPromptSuggestion } from './codex-prompt-suggestion';
import {
  CODEX_THREAD_WRITER_CONFLICT_CODE,
  CODEX_THREAD_WRITER_CONFLICT_MESSAGE,
} from '@/lib/codex-external-turn';

/**
 * Minimal JSON-RPC 2.0 client for `codex app-server` over stdio.
 *
 * The app-server speaks newline-delimited JSON: the client sends `{ method, id,
 * params }` requests and `{ method, params }` notifications; the server replies
 * with `{ id, result }` / `{ id, error }` and streams `{ method, params }`
 * notifications (turn/item lifecycle events). This is the same interface the
 * official VS Code extension uses, and it replaces the older `codex exec --json`
 * one-shot CLI: it gives us a real protocol plus token-level streaming
 * (`item/agentMessage/delta`) instead of a single end-of-turn dump.
 *
 * Durable threads use one app-server process per turn and wait for process-tree
 * termination before releasing the session writer. Explicit ephemeral threads
 * may reuse an initialized process by spawn identity. The process is spawned
 * detached so killing its group also takes down any MCP servers it started.
 */

const CLIENT_INFO = {
  name: 'cortex',
  title: 'Cortex',
  version: process.env.npm_package_version || '1.0.0',
};

const APP_SERVER_STDERR_MAX_CHARS = 64 * 1024;
const LOCAL_CONCIERGE_MCP_STARTUP_TIMEOUT_MS = 15_000;
const APP_MCP_DEFAULT_STARTUP_TIMEOUT_MS = 10_000;
const REQUIRED_APP_MCP_CODE_MODE = 'features.code_mode=true';
// A runaway-output guard, not a protocol limit -- exceeding it kills the whole
// connection, so it has to sit well above the largest legitimate frame. 4 MiB
// predates computer-use: one base64 screenshot is already ~0.5-3 MiB, and every
// later turn re-reads them as thread history, so a HUD session that captured
// the screen a couple of times tore down its own app-server on the next turn
// and then failed every turn after that with "oversized JSON-RPC frame".
const APP_SERVER_JSON_RPC_FRAME_MAX_CHARS = 64 * 1024 * 1024;
const APP_SERVER_DEVELOPER_INSTRUCTION_MAX_CHARS = 64 * 1024;
// Resume only to attach to the thread: every caller reads `thread.id` and never
// the replayed turns. Without this, app-server serialises the whole history
// into one JSON-RPC line, and a thread holding a few computer-use screenshots
// or pasted images passes APP_SERVER_JSON_RPC_FRAME_MAX_CHARS and kills the
// connection on every later turn ("incomplete oversized response").

export { CODEX_THREAD_WRITER_CONFLICT_CODE, CODEX_THREAD_WRITER_CONFLICT_MESSAGE };

// `thread/start.dynamicTools` is explicitly gated by app-server's experimental
// API capability. Keep this declaration centralized so every app-server
// handshake advertises the same protocol surface.
const APP_SERVER_CAPABILITIES = {
  experimentalApi: true,
  mcpServerOpenaiFormElicitation: true,
};

interface JsonRpcMessage {
  id?: number | string;
  method?: string;
  params?: any;
  result?: any;
  error?: { code?: number; message?: string };
}

interface AppServerClientOptions {
  /** Test-only argv placed before `app-server`; production callers omit it. */
  binArgsPrefix?: readonly string[];
  /**
   * A connection to the Codex daemon to drive instead of spawning an
   * app-server (see daemonClientForThread). Spawn-only options such as MCP
   * servers and env do not apply to it.
   */
  daemonProcess?: DaemonProcessAdapter;
  provider?: CodexHarnessProvider;
  model?: string;
  reasoning?: ReasoningLevel;
  computerControl?: ComputerControlSpawnSpec | null;
  obsidian?: ObsidianSkillsSpec | null;
  openmontage?: OpenMontageMcpSpawnSpec | null;
  aiTrader?: AiTraderMcpSpawnSpec | null;
  w3iHedgeFund?: W3iHedgeFundMcpSpawnSpec | null;
  sweetWalletDashboard?: SweetWalletDashboardMcpSpawnSpec | null;
  reportWeb?: ReportWebMcpSpawnSpec | null;
  crm?: CrmMcpSpawnSpec | null;
  concierge?: LocalConciergeMcpSpawnSpec | null;
  cortexBuilder?: CortexBuilderMcpSpawnSpec | null;
  cortexContext?: CortexContextMcpSpawnSpec | null;
  cortex?: CortexMcpSpawnSpec | null;
  postiz?: PostizMcpSpawnSpec | null;
  openbot?: OpenbotMcpSpawnSpec | null;
  skool?: SkoolMcpSpawnSpec | null;
  appMcps?: AppMcpSpec[];
  nativeAutomation?: NativeAutomationMcpSpawnSpec | null;
  codexHome?: string;
  extraConfig?: string[];
  env?: Record<string, string | undefined>;
  /** Merge `env` over the host environment. Relay callers can disable this
   *  to avoid leaking unrelated renderer/server secrets into a speech shell. */
  inheritEnv?: boolean;
  /** Host secret names that must be removed after environment construction.
   * Provider adapters use this when app-server itself needs a derived local
   * capability but must never inherit the provider's long-lived credential. */
  blockedEnvKeys?: readonly string[];
  /** Cortex-managed API-key auth. The secret is never serialized into a pool key. */
  providerApiKey?: { apiKey: string; revision: string } | null;
}

export interface AppServerTurnInput {
  /** Product identity using the shared app-server transport. */
  provider?: CodexHarnessProvider;
  binPath: string;
  /** Internal test injection; production defaults to an empty prefix. */
  binArgsPrefix?: readonly string[];
  cwd: string;
  /** Existing thread id to resume; omit to start a new thread. */
  sessionId?: string;
  prompt: string;
  /** Stable host guidance for Codex's native developer-instruction channel. */
  systemPrompt?: string;
  model?: string;
  reasoning?: ReasoningLevel;
  /** Per-turn native Codex speed selection; never part of thread or pool identity. */
  fastMode?: FastModeTurnConfig;
  /** Hard kill-timer in ms. 0 (the default) disables it — a turn may run for minutes. */
  timeoutMs?: number;
  /** Called with each streamed text delta as the model produces it. */
  onDelta?: (delta: string) => void;
  /** Called with message boundaries and tool calls as they happen (live transcript). */
  onEvent?: (event: TurnStreamEvent) => void;
  /** Called when Codex asks to run outside the current sandbox. */
  onApproval?: (req: ApprovalRequest, options?: ApprovalCallbackOptions) => Promise<ApprovalDecision>;
  /** The UI's global permission setting. 'full' skips prompting even when
   *  onApproval is supplied; 'plan' runs the turn sandboxed read-only. */
  permissionMode?: PermissionMode;
  /** Optional per-spawn MCP server config for desktop computer control. */
  computerControl?: ComputerControlSpawnSpec | null;
  /** Optional Obsidian skills capability (sandbox socket access + vault guidance). */
  obsidian?: ObsidianSkillsSpec | null;
  /** Optional per-spawn MCP server config for the OpenMontage checkout. */
  openmontage?: OpenMontageMcpSpawnSpec | null;
  /** Optional per-spawn MCP server config for the native AI Trader app. */
  aiTrader?: AiTraderMcpSpawnSpec | null;
  /** Read-only Hyperliquid vault research for the installed W3I Hedge Fund app. */
  w3iHedgeFund?: W3iHedgeFundMcpSpawnSpec | null;
  /** Installed Sweet referral dashboard tools; all operations are read-only. */
  sweetWalletDashboard?: SweetWalletDashboardMcpSpawnSpec | null;
  /** Installed Web3 Accountant public-wallet accounting tools; all operations are read-only. */
  reportWeb?: ReportWebMcpSpawnSpec | null;
  crm?: CrmMcpSpawnSpec | null;
  concierge?: LocalConciergeMcpSpawnSpec | null;
  /** Optional product-scoped MCP server for Cortex Builder assistant turns. */
  cortexBuilder?: CortexBuilderMcpSpawnSpec | null;
  /** Read-only, allowlisted Cortex capability-guide reader. */
  cortexContext?: CortexContextMcpSpawnSpec | null;
  /** First-party Cortex browser and active-call audio actions. */
  cortex?: CortexMcpSpawnSpec | null;
  /** Optional per-spawn MCP server config for the self-hosted Postiz stack. */
  postiz?: PostizMcpSpawnSpec | null;
  openbot?: OpenbotMcpSpawnSpec | null;
  /** Product-gated Skool Social MCP for joined-group research and controlled outreach. */
  skool?: SkoolMcpSpawnSpec | null;
  /** MCP servers contributed by installed manifest apps. */
  appMcps?: AppMcpSpec[];
  /** Optional provider-scoped MCP scheduler adapter. */
  nativeAutomation?: NativeAutomationMcpSpawnSpec | null;
  /** Optional isolated Codex home. Defaults to the user's real ~/.codex. */
  codexHome?: string;
  /** Additional `codex app-server -c key=value` overrides. */
  extraConfig?: string[];
  /** Extra process env for the app-server spawn. */
  env?: Record<string, string | undefined>;
  /** Additional host-secret names removed from the app-server environment. */
  blockedEnvKeys?: readonly string[];
  /** Optional JSON Schema constraining the final assistant response. */
  outputSchema?: Record<string, unknown>;
  /** Host-provided tools registered on a newly created Codex thread. */
  dynamicTools?: Array<Record<string, unknown>>;
  /** Handles app-server `item/tool/call` requests for registered dynamic tools. */
  onDynamicToolCall?: (call: {
    threadId: string;
    turnId: string;
    callId: string;
    namespace: string | null;
    tool: string;
    arguments: unknown;
  }) => Promise<unknown>;
  /** Fires only after a successful dynamic-tool result has been written back
   *  to app-server. Observational callbacks must not delay the RPC response. */
  onDynamicToolResultSent?: (
    call: Parameters<NonNullable<AppServerTurnInput['onDynamicToolCall']>>[0],
    output: unknown,
  ) => void;
  /** Start a non-persisted thread. Ignored when resuming an existing thread. */
  ephemeral?: boolean;
  /** Ask for a predicted next user message when the turn completes
   *  (lib/engines/codex-prompt-suggestion.ts). Only the user's chat turns set it. */
  promptSuggestion?: boolean;
  /** Internal lifecycle signal: fires only after app-server accepts turn/start. */
  onProviderTurnStarted?: (turn: { threadId: string; providerTurnId: string }) => void;
  /** Keep the process warm after a normal turn even with no background
   * terminals (codex-held-threads idle hold). Only callers whose spawn options
   * stay the same across turns (session leases) ask, or a held process could
   * never be reused. */
  idleHold?: boolean;
  /** The session lease in this turn's MCP env; a process spawned for the turn
   * holds it until it exits (lib/codex-session-leases). */
  sessionLease?: string;
  /** Interactive Cortex turn-control lifecycle. Local LLM callers omit this. */
  control?: RunTurnControlCallbacks;
  /** Fires when the user stops the turn: reject so the `finally` kills the
   *  app-server process group and the caller unwinds with an InterruptError. */
  signal?: AbortSignal;
}

export interface AppServerTurnResult {
  sessionId: string;
  reply: string;
}

export interface AppServerCompactionInput {
  provider?: CodexHarnessProvider;
  binPath: string;
  /** Internal test injection; production defaults to an empty prefix. */
  binArgsPrefix?: readonly string[];
  cwd: string;
  sessionId: string;
  model?: string;
  codexHome?: string;
  extraConfig?: string[];
  env?: Record<string, string | undefined>;
  blockedEnvKeys?: readonly string[];
  signal?: AbortSignal;
}

interface ThreadPolicy {
  approvalPolicy: 'on-request' | 'never';
  sandbox: 'read-only' | 'workspace-write' | 'danger-full-access';
}

interface PooledClient {
  client: AppServerClient;
  key: string;
  cwd: string;
  threadId: string | null;
  busy: boolean;
  lastUsed: number;
  lastPolicy?: ThreadPolicy;
  lastSystemPrompt?: string;
  idleTimer?: NodeJS.Timeout;
  throwaway?: boolean;
  /** Session lease this process was spawned with (lib/codex-session-leases). */
  sessionLease?: string;
  /** An MCP transport failed; this process must never be reused with a dead catalog entry. */
  mcpTransportUnhealthy?: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexAppServerPool: Map<string, PooledClient> | undefined;
  // eslint-disable-next-line no-var
  var __cortexAppServerPoolExitHook: boolean | undefined;
  // eslint-disable-next-line no-var
  var __cortexDaemonTurns: Set<DaemonTurnShutdown> | undefined;
}

// Next bundles this module into each route, and development recompiles reload
// it without releasing earlier copies. A per-copy pool and `exit` hook made
// every reload add a process listener that pinned its whole bundle (and caches)
// in memory, so keep one process-wide pool and register the hook once.
const APP_SERVER_POOL: Map<string, PooledClient> = globalThis.__cortexAppServerPool ??= new Map();
const IDLE_EVICT_MS = 5 * 60_000;

/** A turn running on the Codex daemon, which keeps running it after Cortex exits. */
interface DaemonTurnShutdown {
  stop(): void;
  readonly settled: Promise<void>;
}
// Process-wide for the same reason as the pool: the quit route is another bundle.
const ACTIVE_DAEMON_TURNS: Set<DaemonTurnShutdown> = globalThis.__cortexDaemonTurns ??= new Set();

function deletePooledClient(entry: PooledClient): boolean {
  if (APP_SERVER_POOL.get(entry.key) !== entry) return false;
  APP_SERVER_POOL.delete(entry.key);
  return true;
}

type AppServerGoalOperation =
  | { kind: 'get'; threadId: string }
  | { kind: 'set'; threadId: string; objective: string; status?: EngineGoalStatus; tokenBudget?: number | null }
  | { kind: 'status'; threadId: string; status: EngineGoalStatus }
  | { kind: 'clear'; threadId: string };

/**
 * Drives a single Codex turn end-to-end and resolves with the (possibly new)
 * thread id and the final assistant reply.
 */
function poolKey(binPath: string, cwd: string, options: AppServerClientOptions): string {
  return JSON.stringify({
    provider: options.provider ?? 'codex',
    binPath,
    binArgsPrefix: options.binArgsPrefix ?? [],
    cwd,
    codexHome: options.codexHome ?? null,
    extraConfig: options.extraConfig ?? [],
    env: stableRecord(options.env),
    blockedEnvKeys: [...(options.blockedEnvKeys || [])].map((key) => key.toUpperCase()).sort(),
    providerApiKeyRevision: options.providerApiKey?.revision ?? null,
    computerControl: options.computerControl ?? null,
    obsidian: options.obsidian ?? null,
    openmontage: options.openmontage ?? null,
    aiTrader: options.aiTrader ?? null,
    w3iHedgeFund: options.w3iHedgeFund ?? null,
    sweetWalletDashboard: options.sweetWalletDashboard ?? null,
    reportWeb: options.reportWeb ?? null,
    cortexBuilder: options.cortexBuilder ?? null,
    cortexContext: options.cortexContext ?? null,
    // The handoff path is random and consumed at spawn; what the child runs
    // with is the handed-off environment, which `identity` digests.
    cortex: options.cortex
      ? { nodeBin: options.cortex.nodeBin, serverPath: options.cortex.serverPath, identity: options.cortex.identity }
      : null,
    postiz: options.postiz ?? null,
    openbot: options.openbot ?? null,
    skool: options.skool ?? null,
    appMcps: options.appMcps ?? [],
    crm: options.crm ?? null,
    concierge: options.concierge ?? null,
    nativeAutomation: options.nativeAutomation ?? null,
  });
}

/** Paths (never values) where two `poolKey` strings differ, e.g. `crm.env.CORTEX_CRM_MCP_TOKEN`. */
export function spawnKeyDifferences(left: string, right: string): string[] {
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, at: string) => {
    if (out.length >= 32 || JSON.stringify(a) === JSON.stringify(b)) return;
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      // `env` is [key, value] pairs: name the key, not the index.
      a.forEach((item, index) => walk(item, b[index], Array.isArray(item) && typeof item[0] === 'string' && item[0] === (b[index] as unknown[])?.[0]
        ? `${at}.${item[0]}` : `${at}[${index}]`));
      return;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], at ? `${at}.${key}` : key);
      }
      return;
    }
    out.push(at || '(root)');
  };
  try { walk(JSON.parse(left), JSON.parse(right), ''); } catch { return ['(unparsable)']; }
  return out;
}

function stableRecord(value: Record<string, string | undefined> | undefined): Array<[string, string | null]> {
  return Object.entries(value ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, entry]) => [key, entry ?? null]);
}

function spawnOptionsForPool(options: AppServerClientOptions): AppServerClientOptions {
  const { model: _model, reasoning: _reasoning, ...rest } = options;
  return rest;
}

const CODEX_EPHEMERAL_AUTH_CONFIG = 'cli_auth_credentials_store="ephemeral"';

/**
 * Keep Cortex's optional API key process-local. Codex's normal API-key login
 * replaces the shared auth.json used by the CLI, desktop app and web-history
 * bridge; an ephemeral app-server store leaves that provider-owned login alone.
 */
function withManagedCodexAuth(options: AppServerClientOptions): AppServerClientOptions {
  if (
    (options.provider ?? 'codex') !== 'codex'
    || options.daemonProcess
    || options.providerApiKey === null
    || isChatGptWebModel(options.model)
    || (options.codexHome && path.resolve(options.codexHome) !== path.resolve(CODEX_HOME_DIR))
  ) return options;
  const providerApiKey = options.providerApiKey ?? activeProviderApiKey('codex');
  if (!providerApiKey) return options;
  return {
    ...options,
    providerApiKey,
    extraConfig: [
      ...(options.extraConfig || []).filter((entry) => !entry.startsWith('cli_auth_credentials_store=')),
      CODEX_EPHEMERAL_AUTH_CONFIG,
    ],
  };
}

async function terminateClient(entry: PooledClient): Promise<void> {
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
  }
  if (!entry.throwaway) deletePooledClient(entry);
  entry.client.clearTurnHandlers();
  try { entry.client.close(); } catch { /* already closed */ }
  await entry.client.whenTerminated();
  // Its MCP children exited with it; their session lease must not outlive them.
  if (entry.sessionLease) releaseCodexSessionLeaseProcess(entry.sessionLease);
  entry.sessionLease = undefined;
}

async function acquireClient(
  binPath: string,
  cwd: string,
  options: AppServerClientOptions,
  poolable: boolean,
): Promise<PooledClient> {
  const spawnOptions = spawnOptionsForPool(withManagedCodexAuth(options));
  const key = poolKey(binPath, cwd, spawnOptions);
  if (!poolable) {
    const entry: PooledClient = {
      client: new AppServerClient(binPath, cwd, undefined, spawnOptions),
      key,
      cwd,
      threadId: null,
      busy: true,
      lastUsed: Date.now(),
      throwaway: true,
    };
    try {
      await initializeClient(entry.client);
      return entry;
    } catch (error) {
      await terminateClient(entry);
      throw error;
    }
  }
  let entry = APP_SERVER_POOL.get(key);
  if (entry?.mcpTransportUnhealthy) {
    await terminateClient(entry);
    entry = undefined;
  }
  if (entry && !entry.client.isAlive()) {
    deletePooledClient(entry);
    entry = undefined;
  }
  if (entry?.busy) {
    const client = new AppServerClient(binPath, cwd, undefined, spawnOptions);
    try {
      await initializeClient(client);
    } catch (error) {
      await terminateClient({ client, key, cwd, threadId: null, busy: true, lastUsed: Date.now(), throwaway: true });
      throw error;
    }
    return { client, key, cwd, threadId: null, busy: true, lastUsed: Date.now(), throwaway: true };
  }
  if (!entry) {
    const client = new AppServerClient(binPath, cwd, undefined, spawnOptions);
    // Reserve the key before initialize yields. A concurrent cold turn then uses
    // a throwaway client instead of starting a second reusable entry that can
    // overwrite this one in the pool.
    entry = { client, key, cwd, threadId: null, busy: true, lastUsed: Date.now() };
    APP_SERVER_POOL.set(key, entry);
    try {
      await initializeClient(client);
    } catch (error) {
      await terminateClient(entry);
      throw error;
    }
    return entry;
  }
  entry.busy = true;
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
  }
  return entry;
}

/** Providers whose threads live in the user's own Codex home, which the Codex daemon serves. */
const DAEMON_SHARED_PROVIDER: Record<CodexHarnessProvider, boolean> = { codex: true, meta: false };
/** Bound for each Stop step (interrupt, its terminal event, keeping the partial reply). */
const STOP_STEP_TIMEOUT_MS = 3_000;
/** Bounded wait for a just-exited process-group leader to be reaped (macOS reports EPERM until then). */
const ZOMBIE_REAP_RETRY_MS = 100;
const ZOMBIE_REAP_RETRIES = 20;

const WINDOWS_TASKKILL_ALREADY_GONE_PATTERN =
  /ERROR:\s*The process with PID \d+ \(child process of PID \d+\) could not be terminated\.\s*Reason:\s*There is no running instance of the task\.?/gi;

export function isBenignWindowsTaskkillRace(
  error: { code?: unknown; message?: string } | null | undefined,
  stdout: string | Buffer | null | undefined,
  stderr: string | Buffer | null | undefined,
  leaderGone: boolean,
): boolean {
  if (!error || !leaderGone) return false;
  const detail = [stdout, stderr, error.message]
    .filter((value): value is string | Buffer => value !== null && value !== undefined)
    .map((value) => String(value))
    .join('\n')
    .replace(/\s+/g, ' ')
    .trim();
  if (!WINDOWS_TASKKILL_ALREADY_GONE_PATTERN.test(detail)) {
    WINDOWS_TASKKILL_ALREADY_GONE_PATTERN.lastIndex = 0;
    return false;
  }
  WINDOWS_TASKKILL_ALREADY_GONE_PATTERN.lastIndex = 0;
  const remainder = detail
    .replace(WINDOWS_TASKKILL_ALREADY_GONE_PATTERN, ' ')
    .replace(/Command failed:\s*taskkill(?:\.exe)?\s+\/pid\s+\d+\s+\/T\s+\/F/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  WINDOWS_TASKKILL_ALREADY_GONE_PATTERN.lastIndex = 0;
  return !/\bERROR\b|access (?:is )?denied|could not be terminated/i.test(remainder);
}

function isProcessGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/**
 * Codex Remote Control (lib/codex-remote-control): once the Codex daemon has a
 * thread loaded — the ChatGPT app keeps every thread it opens loaded — the
 * daemon holds that thread's rollout writer and a separately spawned
 * app-server cannot resume it. Operations on such a thread run on a daemon
 * connection instead. Isolated Codex homes and ChatGPT Web routing never share
 * the daemon. Returns an uninitialized client, or null (normal spawn path) on
 * any doubt.
 */
async function daemonClientForThread(
  binPath: string,
  cwd: string,
  options: AppServerClientOptions,
  threadId: string | undefined,
): Promise<AppServerClient | null> {
  // A shared daemon owns the user's persisted Codex login. Managed API-key
  // turns must use a spawned app-server with an ephemeral credential store.
  if (options.providerApiKey) return null;
  if (!threadId || !DAEMON_SHARED_PROVIDER[options.provider ?? 'codex'] || options.codexHome) return null;
  if (isChatGptWebModel(options.model)) return null;
  if (!(await daemonOwnsCodexThread(threadId))) return null;
  let daemonProcess: DaemonProcessAdapter;
  try {
    daemonProcess = await connectDaemonProcess(daemonSocketPath());
  } catch (error) {
    console.warn('[codex-remote-control] daemon connection failed; using a spawned app-server', {
      threadId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
  console.info('[codex-remote-control] routing thread through the Codex daemon', { threadId });
  return new AppServerClient(binPath, cwd, undefined, { ...options, daemonProcess });
}

function withinStopStep<T>(work: Promise<T>): Promise<T | undefined> {
  return Promise.race([work, new Promise<undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), STOP_STEP_TIMEOUT_MS);
    timer.unref?.();
  })]);
}

/**
 * Ends a turn the user stopped (or that timed out) before its client goes away.
 *
 * It interrupts explicitly, because a Codex daemon keeps running a turn whose
 * client disconnected. Codex then drops the message that was still streaming
 * from the rollout, although every client already showed it (the ChatGPT app
 * keeps it on screen). The partial reply is added back as an assistant message
 * with `thread/inject_items`, so Cortex, the phone and the model all keep what
 * was said. Each step is bounded and best-effort: Stop still completes if one fails.
 */
async function stopProviderTurn(
  client: AppServerClient,
  turn: { threadId: string; turnId: string },
  options: { providerTurnEnded: Promise<void>; partialReply: string; providerLabel: string },
): Promise<void> {
  const logFailure = (step: string) => (error: unknown) => {
    console.warn(`[codex-app-server] ${step} after Stop failed`, {
      provider: options.providerLabel,
      ...turn,
      error: error instanceof Error ? error.message : String(error),
    });
  };
  await withinStopStep(client.request('turn/interrupt', turn).catch(logFailure('turn/interrupt')));
  const partialReply = options.partialReply.trim();
  if (!partialReply || !client.isAlive()) return;
  // Injecting while the turn is still winding down could land inside it; wait for its terminal event.
  await withinStopStep(options.providerTurnEnded);
  if (!client.isAlive()) return;
  await withinStopStep(client.request('thread/inject_items', {
    threadId: turn.threadId,
    items: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: partialReply }] }],
  }).catch(logFailure('keeping the partial reply')));
}

interface ThreadOperationClient {
  client: AppServerClient;
  /** A held process (see codex-held-threads): already initialized, owned by its holder. */
  held: boolean;
  /** Ends the operation's use of the client: closes it, or returns a held one to its holder. */
  release(): void;
}

/**
 * The client for a one-off thread operation: the held process when Cortex
 * keeps the thread's background terminals alive (it owns the writer), else
 * the daemon's when it owns the thread, else a spawned one.
 */
async function dedicatedClientForThread(
  binPath: string,
  cwd: string,
  options: AppServerClientOptions,
  threadId: string | undefined,
): Promise<ThreadOperationClient> {
  options = withManagedCodexAuth(options);
  const borrowed = borrowHeldCodexThread<PooledClient>(threadId);
  if (borrowed) {
    const expectedKey = poolKey(binPath, cwd, spawnOptionsForPool(options));
    if (borrowed.entry.key === expectedKey) {
      return { client: borrowed.entry.client, held: true, release: borrowed.release };
    }
    // A held thread can outlive a credential rotation. Return it to its owner;
    // the new operation must not borrow a client authenticated with the old key.
    borrowed.release();
  }
  const client = (await daemonClientForThread(binPath, cwd, options, threadId)) ?? new AppServerClient(binPath, cwd, undefined, options);
  return { client, held: false, release: () => client.close() };
}

export async function initializeClient(client: AppServerClient): Promise<void> {
  await client.request('initialize', {
    clientInfo: CLIENT_INFO,
    capabilities: APP_SERVER_CAPABILITIES,
  });
  client.notify('initialized', {});
  await client.activateManagedProviderApiKey();
}

function samePolicy(a: ThreadPolicy | undefined, b: ThreadPolicy): boolean {
  return !!a && a.approvalPolicy === b.approvalPolicy && a.sandbox === b.sandbox;
}

function sameThreadContext(entry: PooledClient, sessionId: string, policy: ThreadPolicy, systemPrompt: string | undefined): boolean {
  return entry.threadId === sessionId
    && samePolicy(entry.lastPolicy, policy)
    && (entry.lastSystemPrompt || '') === (systemPrompt || '');
}

function releaseClient(entry: PooledClient): void {
  entry.busy = false;
  entry.lastUsed = Date.now();
  entry.client.clearTurnHandlers();
  entry.idleTimer = setTimeout(() => {
    if (!entry.busy) {
      try { entry.client.close(); } catch { /* already closed */ }
      deletePooledClient(entry);
    }
  }, IDLE_EVICT_MS);
  entry.idleTimer.unref?.();
}

interface RequiredAppMcpWaiter {
  spec: AppMcpSpec;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
}

type FirstPartyMcpName = 'cortex' | 'cortex_context';
const FIRST_PARTY_MCP_STARTUP_TIMEOUT_MS = 15_000;

interface FirstPartyMcpWaiter {
  name: FirstPartyMcpName;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
}

function firstPartyMcpError(name: FirstPartyMcpName, detail: string): Error {
  return httpError(
    `The required ${name} MCP could not start before this turn: ${detail}`,
    503,
    'cortex_mcp_unavailable',
  );
}

function createFirstPartyMcpWaiters(names: readonly FirstPartyMcpName[]): Map<FirstPartyMcpName, FirstPartyMcpWaiter> {
  return new Map(names.map((name) => {
    let resolvePromise!: () => void;
    let rejectPromise!: (error: Error) => void;
    const waiter: FirstPartyMcpWaiter = {
      name,
      promise: new Promise<void>((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
      }),
      resolve: () => {},
      reject: () => {},
      settled: false,
    };
    waiter.resolve = () => {
      if (waiter.settled) return;
      waiter.settled = true;
      if (waiter.timer) clearTimeout(waiter.timer);
      resolvePromise();
    };
    waiter.reject = (error) => {
      if (waiter.settled) return;
      waiter.settled = true;
      if (waiter.timer) clearTimeout(waiter.timer);
      rejectPromise(error);
    };
    waiter.timer = setTimeout(() => {
      waiter.reject(firstPartyMcpError(name, `readiness timed out after ${Math.round(FIRST_PARTY_MCP_STARTUP_TIMEOUT_MS / 1000)}s`));
    }, FIRST_PARTY_MCP_STARTUP_TIMEOUT_MS);
    waiter.timer.unref?.();
    return [name, waiter] as const;
  }));
}

export function mcpTransportFailure(item: any): {
  server: string;
  tool: string | null;
  readOnly: boolean;
  message: string;
} | null {
  const server = typeof item?.server === 'string' ? item.server.trim() : '';
  if (!['mcpToolCall', 'McpToolCall'].includes(item?.type)
    || !server || server.length > 256 || /[\u0000-\u001f\u007f]/.test(server)
    || item?.status !== 'failed') return null;
  const message = typeof item?.error?.message === 'string'
    ? item.error.message
    : typeof item?.error === 'string' ? item.error : '';
  if (!/(?:transport|connection) closed/i.test(message)) return null;
  return {
    server,
    tool: typeof item.tool === 'string' ? item.tool : null,
    readOnly: item.readOnlyHint === true,
    message: 'transport_closed',
  };
}

function requiredAppMcpError(
  spec: AppMcpSpec,
  provider: CodexHarnessProvider,
  detail: string,
): Error {
  if (spec.appId) {
    recordAppMcpFailure(spec.appId, provider, 'mcp_startup_failed');
    reportAppMcpFailure(spec.appId, 'mcp_startup_failed');
  }
  return httpError(
    `The required ${spec.name} MCP could not start before this turn: ${detail}`,
    503,
    'app_mcp_unavailable',
  );
}

function createRequiredAppMcpWaiters(
  specs: readonly AppMcpSpec[],
  provider: CodexHarnessProvider,
): Map<string, RequiredAppMcpWaiter> {
  return new Map(specs.filter((spec) => spec.required).map((spec) => {
    let resolvePromise!: () => void;
    let rejectPromise!: (error: Error) => void;
    const waiter: RequiredAppMcpWaiter = {
      spec,
      promise: new Promise<void>((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
      }),
      resolve: () => {},
      reject: () => {},
      settled: false,
    };
    waiter.resolve = () => {
      if (waiter.settled) return;
      waiter.settled = true;
      if (waiter.timer) clearTimeout(waiter.timer);
      resolvePromise();
    };
    waiter.reject = (error) => {
      if (waiter.settled) return;
      waiter.settled = true;
      if (waiter.timer) clearTimeout(waiter.timer);
      rejectPromise(error);
    };
    const timeoutMs = Math.max(1, spec.startupTimeoutSec ?? APP_MCP_DEFAULT_STARTUP_TIMEOUT_MS / 1000) * 1000;
    waiter.timer = setTimeout(() => {
      waiter.reject(requiredAppMcpError(spec, provider, `readiness timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    waiter.timer.unref?.();
    return [spec.name, waiter] as const;
  }));
}

/**
 * Codex app-server keeps the signed-in account in memory, so after a sign-out
 * no pooled process may serve another turn. Idle processes stop now; a process
 * running a turn leaves the pool and finishes that turn, and its idle timer
 * closes it afterwards. Returns how many processes were retired.
 */
export async function retireAppServerPoolAfterSignOut(): Promise<number> {
  const entries = [...APP_SERVER_POOL.values()];
  await Promise.all(entries.map((entry) => (entry.busy
    ? Promise.resolve(void deletePooledClient(entry))
    : terminateClient(entry).catch(() => { /* already gone */ }))));
  return entries.length;
}

/** Idle hold while Remote Control is on: long enough for a conversation, short for the phone. */
const REMOTE_CONTROL_IDLE_HOLD_MS = 10 * 60_000;

export function disposeAppServerPool(options: { emergency?: boolean } = {}): void {
  void releaseAllHeldCodexThreads(options);
  for (const entry of APP_SERVER_POOL.values()) {
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    try {
      if (options.emergency) entry.client.emergencyKillProcessTreeSync();
      else entry.client.close();
    } catch { /* already closed */ }
  }
  APP_SERVER_POOL.clear();
}

if (!globalThis.__cortexAppServerPoolExitHook) {
  globalThis.__cortexAppServerPoolExitHook = true;
  process.once('exit', () => disposeAppServerPool({ emergency: true }));
}

/**
 * Stops every turn running on the Codex daemon before Cortex quits. Closing
 * the connection leaves a daemon turn running unattended (editing files, or
 * waiting on an approval nobody sees), so each goes through the same path as
 * Stop: `turn/interrupt`, then the partial reply is kept. Bounded so quitting
 * never hangs on a daemon that does not answer. Returns how many were stopped.
 */
export async function interruptDaemonTurnsForShutdown(timeoutMs = 5_000): Promise<number> {
  const turns = [...ACTIVE_DAEMON_TURNS];
  if (!turns.length) return 0;
  for (const turn of turns) turn.stop();
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(turns.map((turn) => turn.settled)),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  clearTimeout(timer);
  return turns.length;
}

export async function runAppServerTurn({
  provider = 'codex',
  binPath,
  binArgsPrefix,
  cwd,
  sessionId,
  prompt,
  systemPrompt: hostSystemPrompt,
  model,
  reasoning,
  fastMode,
  timeoutMs = 0,
  onDelta,
  onEvent,
  onApproval,
  permissionMode,
  computerControl,
  obsidian,
  openmontage,
  aiTrader,
  w3iHedgeFund,
  sweetWalletDashboard,
  reportWeb,
  crm,
  concierge,
  cortexBuilder,
  cortexContext,
  cortex,
  postiz,
  openbot,
  skool,
  appMcps,
  nativeAutomation,
  codexHome,
  extraConfig,
  env,
  blockedEnvKeys,
  outputSchema,
  dynamicTools,
  onDynamicToolCall,
  onDynamicToolResultSent,
  ephemeral,
  promptSuggestion,
  onProviderTurnStarted,
  idleHold,
  sessionLease,
  control,
  signal,
}: AppServerTurnInput): Promise<AppServerTurnResult> {
  const obsidianPrompt = withObsidianGuidance(hostSystemPrompt, obsidian);
  // Guidance is only worth its per-resume tokens where the curated visualize
  // skill is installed; Meta's isolated home has no such plugin.
  const systemPrompt = provider === 'codex' && visualizeGuidanceEnabled(codexHome || undefined)
    ? withVisualizeGuidance(obsidianPrompt)
    : obsidianPrompt;
  const developerGuidance = systemPrompt ? cortexDeveloperGuidance(systemPrompt) : '';
  // Codex reads skills only from CODEX_HOME. The installer covers ~/.codex;
  // Cortex-owned isolated homes (such as Meta's) receive them here.
  if (obsidian && codexHome) {
    try {
      ensureObsidianSkillsInCodexHome(codexHome, obsidian);
    } catch (error) {
      // The turn still has CLI access and vault guidance; only skill discovery degrades.
      console.warn('[obsidian-skills] could not install skills into CODEX_HOME', {
        codexHome,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const clientOptions: AppServerClientOptions = withManagedCodexAuth({
    provider,
    binArgsPrefix,
    model,
    reasoning,
    computerControl,
    obsidian,
    openmontage,
    aiTrader,
    w3iHedgeFund,
    sweetWalletDashboard,
    reportWeb,
    crm,
    concierge,
    cortexBuilder,
    cortexContext,
    cortex,
    postiz,
    openbot,
    skool,
    appMcps,
    nativeAutomation,
    codexHome,
    extraConfig,
    env,
    blockedEnvKeys,
  });
  const effectivePermissionMode = permissionMode || 'default';
  const permissionPolicy = providerPermissionPolicy(provider, effectivePermissionMode);
  const providerLabel = codexHarnessProviderLabel(provider);
  const interactive = !!onApproval && !permissionModeSkipsApprovalRequests(effectivePermissionMode);
  const isPlan = interactive && permissionMode === 'plan';
  // Codex's app-server has no plan-proposal gate like Claude's ExitPlanMode, so
  // plan mode is approximated: a read-only sandbox makes edits impossible, and
  // the prompt is told to propose a plan instead of attempting them. The reply
  // itself is the plan — there's no separate approval step here.
  const threadPolicy: ThreadPolicy = {
    approvalPolicy: permissionPolicy.approvalPolicy === 'on-request' && interactive ? 'on-request' : 'never',
    sandbox: permissionPolicy.sandbox === 'provider-managed' ? 'workspace-write' : permissionPolicy.sandbox,
  };
  const planWrapped = (text: string) => isPlan
    ? `You are in plan mode. Research the codebase and propose a plan for the request below — do not attempt to edit files or run commands that would write, since the sandbox is read-only. End your reply with the proposed plan.\n\n${text}`
    : text;
  // Cortex's hidden per-turn blocks (runtime memory, surface context) ride a
  // separate pre-turn user item when the CLI accepts it, so the user row --
  // which Codex's own apps display verbatim -- holds only what the user typed.
  const hiddenTurnContext = splitHiddenTurnContext(prompt);
  let turnPrompt = planWrapped(prompt);

  // Reply assembly. Deltas stream the text as it is produced; the authoritative
  // final text arrives in the agentMessage `item/completed` (phase
  // "final_answer"). We prefer the completed item but fall back to accumulated
  // deltas so a reply is never lost.
  let finalAnswer: string | null = null;
  let lastAgentText: string | null = null;
  let accumulated = '';
  let nativeSteerTarget: Parameters<NonNullable<RunTurnControlCallbacks['onNativeSteerReady']>>[0] | undefined;

  let resolveTurn!: (reply: string) => void;
  let rejectTurn!: (err: Error) => void;
  const turnDone = new Promise<string>((resolve, reject) => {
    resolveTurn = resolve;
    rejectTurn = reject;
  });
  // A pre-turn native instruction RPC can be waiting when Stop/timeout fires.
  // Keep the terminal promise observed until its enclosing race awaits it.
  turnDone.catch(() => {});

  // A resumed thread is durable even if a caller accidentally repeats the
  // creation-only ephemeral option. Durable processes must never outlive the
  // turn that owns the provider's rollout writer lock.
  // The exception is a process held for the thread's background terminals
  // (codex-held-threads): it already owns the writer, so the turn reuses it.
  const poolable = ephemeral === true && !sessionId;
  // The turn holds its lease from here until a process takes it over:
  // replacing an incompatible holder ends that process (its lease reference)
  // before the process for this turn spawns with the same lease.
  if (sessionLease) retainCodexSessionLease(sessionLease);
  let turnLeaseReference = !!sessionLease;
  let heldEntry: PooledClient | null = null;
  let daemonClient: AppServerClient | null = null;
  let entry: PooledClient;
  try {
    // Resume does not apply a new policy to a loaded thread, so only a holder
    // with the same spawn options and policy is reused; any other is released.
    // A dynamic-tool turn starts a new thread and leaves the holder alone.
    heldEntry = poolable || dynamicTools?.length
      ? null
      : await takeHeldCodexThread<PooledClient>(sessionId, (held) => {
        if (held.mcpTransportUnhealthy) {
          console.info('[codex-app-server] refusing MCP-unhealthy held thread', {
            threadId: sessionId,
            reason: held.mcpTransportUnhealthy,
          });
          return false;
        }
        const key = poolKey(binPath, cwd, spawnOptionsForPool(clientOptions));
        if (held.key === key && samePolicy(held.lastPolicy, threadPolicy)) return true;
        // Names only: the values are credentials. Each name is a spawn input that
        // still changes per turn and so prevents reuse.
        console.info('[codex-app-server] held thread spawn options differ', {
          threadId: sessionId,
          fields: spawnKeyDifferences(held.key, key),
          policyChanged: !samePolicy(held.lastPolicy, threadPolicy),
        });
        return false;
      });
    if (heldEntry) {
      heldEntry.busy = true;
      heldEntry.lastUsed = Date.now();
    }
    // A thread the Codex daemon owns (Remote Control) runs there; a dynamic-tool
    // turn starts a new thread instead of resuming, so it never needs the daemon.
    daemonClient = heldEntry || poolable || dynamicTools?.length
      || appMcps?.some((spec) => spec.required)
      ? null
      : await daemonClientForThread(binPath, cwd, clientOptions, sessionId);
    if (daemonClient) {
      try {
        await initializeClient(daemonClient);
      } catch (error) {
        daemonClient.close();
        throw error;
      }
    }
    entry = heldEntry ?? (daemonClient
      ? { client: daemonClient, key: 'codex-daemon', cwd, threadId: null, busy: true, lastUsed: Date.now(), throwaway: true }
      : await acquireClient(binPath, cwd, clientOptions, poolable));
  } catch (error) {
    if (turnLeaseReference) releaseCodexSessionLeaseProcess(sessionLease!);
    throw error;
  }
  // A process spawned here carries the turn's lease reference for as long as
  // it lives; a reused or daemon process has its own, so the turn's ends now.
  if (turnLeaseReference) {
    turnLeaseReference = false;
    if (!heldEntry && !daemonClient && entry.throwaway) entry.sessionLease = sessionLease;
    else releaseCodexSessionLeaseProcess(sessionLease!);
  }
  const client = entry.client;
  const firstPartyMcpWaiters = createFirstPartyMcpWaiters(
    heldEntry || client.isDaemonConnection
      ? []
      : [
        ...(cortexContext ? ['cortex_context' as const] : []),
        ...(cortex ? ['cortex' as const] : []),
      ],
  );
  const firstPartyMcpsReady = firstPartyMcpWaiters.size > 0
    ? Promise.all([...firstPartyMcpWaiters.values()].map((waiter) => waiter.promise)).then(() => {})
    : null;
  firstPartyMcpsReady?.catch(() => {});
  for (const waiter of firstPartyMcpWaiters.values()) {
    const cached = client.mcpStartupStatus(waiter.name);
    if (cached?.status === 'ready') waiter.resolve();
    else if (cached?.status === 'failed') {
      entry.mcpTransportUnhealthy = `${waiter.name}:startup_failed`;
      waiter.reject(firstPartyMcpError(waiter.name, cached.error || 'the provider reported a startup failure'));
    }
  }
  // A held process already reported its MCPs ready to the turn that spawned it
  // (same spawn options); their startup notifications will not repeat.
  const requiredAppMcpWaiters = createRequiredAppMcpWaiters(heldEntry ? [] : appMcps ?? [], provider);
  const requiredAppMcpsReady = requiredAppMcpWaiters.size > 0
    ? Promise.all([...requiredAppMcpWaiters.values()].map((waiter) => waiter.promise)).then(() => {})
    : null;
  // A failed thread start can bypass the readiness await. Keep the bounded
  // promise rejection handled while the normal finally block tears down the
  // app-server and its MCP children.
  requiredAppMcpsReady?.catch(() => {});
  // The provider turn this call started, for Stop: closing a daemon connection
  // does not stop its turn, so Stop/timeout interrupts it explicitly.
  let providerTurn: { threadId: string; turnId: string } | null = null;
  // Text of the agent message still streaming. Codex drops an interrupted
  // message from the rollout, so Stop keeps it (see keepInterruptedReply).
  let streamingAgentText = '';
  let resolveProviderTurnEnded!: () => void;
  const providerTurnEnded = new Promise<void>((resolve) => { resolveProviderTurnEnded = resolve; });
  const conciergeMcpReadyState: {
    resolve: (() => void) | null;
    reject: ((error: Error) => void) | null;
  } = { resolve: null, reject: null };
  let conciergeMcpStartupTimer: ReturnType<typeof setTimeout> | undefined;
  // The daemon runs its threads with its own MCP configuration, so the
  // concierge child is never attached there and has no readiness to await.
  const conciergeMcpReady = concierge && !client.isDaemonConnection && !heldEntry
    ? new Promise<void>((resolve, reject) => {
      conciergeMcpReadyState.resolve = () => {
        if (conciergeMcpStartupTimer) clearTimeout(conciergeMcpStartupTimer);
        conciergeMcpStartupTimer = undefined;
        resolve();
      };
      conciergeMcpReadyState.reject = (error) => {
        if (conciergeMcpStartupTimer) clearTimeout(conciergeMcpStartupTimer);
        conciergeMcpStartupTimer = undefined;
        reject(error);
      };
      conciergeMcpStartupTimer = setTimeout(() => {
        conciergeMcpReadyState.reject?.(httpError(
          `The Local Concierge MCP did not become ready within ${LOCAL_CONCIERGE_MCP_STARTUP_TIMEOUT_MS}ms.`,
          503,
          'local_concierge_mcp_unavailable',
        ));
      }, LOCAL_CONCIERGE_MCP_STARTUP_TIMEOUT_MS);
      conciergeMcpStartupTimer.unref?.();
    })
    : null;
  // A failed thread-start can bypass the readiness await. Keep the bounded
  // promise rejection handled while the normal finally block tears down the
  // app-server and its MCP child.
  conciergeMcpReady?.catch(() => {});

  client.setTurnHandlers({
    onApproval,
    onDynamicToolCall,
    onDynamicToolResultSent,
    onNotification: (method, params) => {
    if (method === 'mcpServer/startupStatus/updated' && typeof params?.name === 'string') {
      const firstPartyWaiter = firstPartyMcpWaiters.get(params.name as FirstPartyMcpName);
      if (firstPartyWaiter && !firstPartyWaiter.settled && params.status === 'ready') {
        firstPartyWaiter.resolve();
      } else if (firstPartyWaiter && !firstPartyWaiter.settled && params.status === 'failed') {
        const detail = typeof params.error === 'string' && params.error.trim()
          ? params.error.trim()
          : 'the provider reported a startup failure';
        entry.mcpTransportUnhealthy = `${params.name}:startup_failed`;
        firstPartyWaiter.reject(firstPartyMcpError(params.name as FirstPartyMcpName, detail));
      }
      const waiter = requiredAppMcpWaiters.get(params.name);
      if (waiter && !waiter.settled && params.status === 'ready') {
        waiter.resolve();
      } else if (waiter && !waiter.settled && params.status === 'failed') {
        const detail = typeof params.error === 'string' && params.error.trim()
          ? params.error.trim()
          : 'the provider reported a startup failure';
        waiter.reject(requiredAppMcpError(waiter.spec, provider, detail));
      }
    }
    if (method === 'item/completed') {
      const failure = mcpTransportFailure(params?.item);
      if (failure) entry.mcpTransportUnhealthy = `${failure.server}:${failure.message}`;
    }
    if (
      concierge
      && conciergeMcpReady
      && method === 'mcpServer/startupStatus/updated'
      && params?.name === LOCAL_CONCIERGE_MCP_NAME
    ) {
      if (params.status === 'ready') {
        conciergeMcpReadyState.resolve?.();
      } else if (params.status === 'failed') {
        conciergeMcpReadyState.reject?.(httpError(
          'The Local Concierge MCP could not start for this turn.',
          503,
          'local_concierge_mcp_unavailable',
        ));
      }
    }
    const notificationTurnId = stringValue(params?.turnId) || stringValue(params?.turn_id);
    const notificationThreadId = stringValue(params?.threadId) || stringValue(params?.thread_id);
    if (providerTurn && method.startsWith('item/') && (
      notificationTurnId && notificationTurnId !== providerTurn.turnId
      || notificationThreadId && notificationThreadId !== providerTurn.threadId
    )) return;
    switch (method) {
      case 'item/started': {
        // Surface structure live: each agent message opens a new text bubble, and
        // each tool item shows up as it begins — rather than appearing only after
        // the turn ends and the rollout is re-fetched.
        const item = params?.item;
        if (item?.type === 'agentMessage') {
          streamingAgentText = '';
          onEvent?.({ type: 'message' });
          // An async item never streams deltas, so it is presented here whole.
          if (item.delivery === 'async') {
            const asyncQuestion = codexAsyncQuestionPresentation(item.questions);
            if (asyncQuestion?.kind === 'question') {
              onEvent?.({ type: 'tool', name: 'AskUserQuestion', input: asyncQuestion.input, id: item.id });
            } else if (typeof item.text === 'string' && item.text.trim()) {
              accumulated += item.text;
              onDelta?.(item.text);
            }
          }
        } else {
          const tool = toolEventFromItem(item);
          if (tool) onEvent?.(tool);
        }
        break;
      }
      case 'item/agentMessage/delta': {
        const delta = String(params?.delta ?? '');
        if (delta) {
          accumulated += delta;
          streamingAgentText += delta;
          onDelta?.(delta);
        }
        break;
      }
      case 'item/completed': {
        const item = params?.item;
        if (item?.type === 'agentMessage' && typeof item.text === 'string') {
          streamingAgentText = '';
          // Async items carry phase final_answer, yet the turn keeps going: a
          // question to the user must not become the turn's reply.
          if (item.delivery === 'async') break;
          const text = humanizeToolJsonText(item.text);
          // A turn can end with an empty message after the real answer (a
          // sub-agent's late report starts one more model round that says
          // nothing). It must not replace the answer already received.
          if (!text.trim()) break;
          lastAgentText = text;
          if (item.phase === 'final_answer') finalAnswer = text;
          break;
        }
        // A finished MCP tool call carries its raw result content here —
        // unlike the Claude CLI, app-server does not flatten resource blocks —
        // so a UI resource can be lifted out and attached to the call's own
        // item, which shares this id with the item/started that opened it.
        const content = item?.result?.content;
        const ui = uiRefFromToolResult(content);
        const computerUse = computerUsePreviewEnabled() && isCodexComputerUseItem(item)
          ? materializeComputerUseResult({
              input: item.arguments,
              content,
              failed: item.status === 'failed' || !!item.error || item?.result?.isError === true,
              source: 'codex',
            })
          : null;
        if ((ui || computerUse) && typeof item?.id === 'string') {
          onEvent?.({
            type: 'tool_result',
            toolUseId: item.id,
            ...(ui ? { ui } : {}),
            ...(computerUse ? { computerUse } : {}),
          });
        }
        break;
      }
      case 'turn/completed': {
        const turn = params?.turn;
        // Sub-agents report their own turn completion over the same app-server
        // connection as the parent. Settling the parent on that notification
        // tears down its durable process and interrupts every remaining child.
        // Match the exact turn we started for every transport, not only daemon
        // connections where other clients can produce the same shape.
        const completedTurnId = stringValue(turn?.id) || notificationTurnId;
        if (providerTurn && completedTurnId && completedTurnId !== providerTurn.turnId) break;
        resolveProviderTurnEnded();
        control?.onNativeSteerClosed?.(nativeSteerTarget);
        if (turn?.status === 'completed') {
          if (promptSuggestion && ephemeral !== true && entry.threadId && completedTurnId) {
            startCodexPromptSuggestion(client, provider, entry.threadId, completedTurnId, prompt);
          }
          resolveTurn(humanizeToolJsonText(finalAnswer || lastAgentText || accumulated));
        } else {
          rejectTurn(codexProtocolError(turn?.error, `turn ${turn?.status || 'failed'}`));
        }
        break;
      }
      case 'error': {
        // App-server v2 emits transient transport notifications while it owns
        // reconnection. They are not a terminal turn result: rejecting here
        // turns a recoverable 503/WebSocket retry into a false Cortex 502 and
        // detaches the caller before the later turn/completed notification.
        if (params?.willRetry === true) break;
        rejectTurn(codexProtocolError(params, `${providerLabel} reported an error`));
        break;
      }
    }
    },
  });

  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          rejectTurn(httpError(`${providerLabel} timed out after ${Math.round(timeoutMs / 1000)}s`, 504));
        }, timeoutMs)
      : undefined;
  timer?.unref();

  // A user "stop" rejects the turn; the `finally` below then kills the app-server
  // process group (client.close), so generation actually halts.
  const onAbort = () => rejectTurn(interruptErrorFromSignal(signal));
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  let quitting = false;
  let settleDaemonTurn: (() => void) | undefined;
  const daemonTurn: DaemonTurnShutdown | null = daemonClient
    ? {
        stop: () => {
          quitting = true;
          rejectTurn(httpError(`${providerLabel} turn stopped because Cortex is quitting`, 503, 'cortex_quitting'));
        },
        settled: new Promise<void>((resolve) => { settleDaemonTurn = resolve; }),
      }
    : null;
  if (daemonTurn) ACTIVE_DAEMON_TURNS.add(daemonTurn);

  let turnFailed = false;
  try {
    // thread.id == thread.sessionId == the on-disk rollout id, so the same value
    // round-trips through thread/resume and is what listProjects/readSession look
    // sessions up by. Interactive UI turns run in workspace-write/on-request so
    // escalations flow through the browser; headless callers keep legacy full
    // access because they have no approval UI.
    let threadId = sessionId && sameThreadContext(entry, sessionId, threadPolicy, systemPrompt)
      ? sessionId
      : '';
    const resumesExistingThread = !!sessionId;
    if (!threadId) {
      // A turn on an existing session always resumes it. Codex ignores
      // `dynamicTools` on resume; those turns get their host tools over MCP.
      const thread = sessionId
        ? await resumeAfterPeerYield(sessionId, () => client.request('thread/resume', {
            threadId: sessionId,
            cwd,
            excludeTurns: true,
            ...(developerGuidance ? { developerInstructions: developerGuidance } : {}),
            ...threadPolicy,
          }))
        : await client.request('thread/start', {
            cwd,
            ...(model ? { model } : {}),
            ...(developerGuidance ? { developerInstructions: developerGuidance } : {}),
            ephemeral,
            ...(dynamicTools?.length ? { dynamicTools } : {}),
            ...threadPolicy,
          });
      threadId = thread?.thread?.id;
      entry.threadId = threadId || null;
      entry.lastPolicy = threadPolicy;
      entry.lastSystemPrompt = systemPrompt || '';
    }
    if (!threadId) throw httpError(`${providerLabel} returned no chat id`, 500);
    logAction({
      source: 'host', provider, sessionId: threadId, ephemeral: ephemeral === true,
      action: sessionId ? 'thread.resume' : 'thread.start',
      why: sessionId ? 'the turn was sent to an existing session' : 'the turn came without a session (new chat or one-off run)',
      ...(sessionId && sessionId !== threadId ? { requestedSessionId: sessionId } : {}),
    });
    trackLiveCodexThread(threadId, client);
    if (resumesExistingThread && systemPrompt && systemPrompt.length > APP_SERVER_DEVELOPER_INSTRUCTION_MAX_CHARS) {
      throw httpError(`${providerLabel} developer guidance exceeds Cortex's ${APP_SERVER_DEVELOPER_INSTRUCTION_MAX_CHARS}-character guidance limit`, 413);
    }
    // Codex keeps developer messages in the thread, so inject only when the
    // newest guidance the model still sees differs (changed, compacted away,
    // rewound, or written by an older Cortex).
    if (resumesExistingThread && developerGuidance && await Promise.race([
      needsCortexGuidanceInjection(() => client.request('thread/read', { threadId }), developerGuidance),
      turnDone.then(() => true),
    ])) {
      // `thread/inject_items` is the v2-native channel for a model-visible
      // Responses item. The developer role preserves the same thread id and
      // leaves user input/transcript rows untouched, unlike smuggling state
      // into the user prompt or rewriting a rollout. Await it before turn/start
      // so an unsupported CLI fails closed rather than running stale guidance.
      const injection = client.request('thread/inject_items', {
        threadId,
        items: [{
          type: 'message',
          role: 'developer',
          content: [{ type: 'input_text', text: developerGuidance }],
        }],
      });
      // A pre-turn RPC has no provider turn id to interrupt. Race it with the
      // same terminal signals as generation so Stop, timeout, and app-server
      // closure cannot leave the route awaiting a silent injection forever.
      injection.catch(() => {});
      try {
        await Promise.race([
          injection,
          turnDone,
          client.whenClosed().then(() => {
            throw httpError(`${providerLabel} closed before current developer guidance was applied`, 503);
          }),
        ]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/method not found|unsupported method|\b-32601\b/i.test(message)) {
          throw httpError(
            `${providerLabel} cannot refresh resumed Cortex guidance because this Codex CLI lacks thread/inject_items. Update Codex CLI and retry.`,
            409,
            'codex_developer_injection_unsupported',
          );
        }
        throw error;
      }
    }
    if (hiddenTurnContext.context) {
      // Same trust tier as the inline prompt: a user-role item, never developer.
      // Injected before turn/start it is model-visible but outside any turn, so
      // Codex's thread projection (and its title preview) omit it. An explicit
      // RPC rejection means nothing was applied: fall back to the inline prompt.
      // Closure, Stop, or timeout leave delivery unknown and fail the turn.
      let rejected = false;
      const injection = client.request('thread/inject_items', {
        threadId,
        items: [{
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: hiddenTurnContext.context }],
        }],
      }).catch((error) => {
        if (!client.isAlive()) throw error;
        rejected = true;
      });
      await Promise.race([
        injection,
        turnDone,
        client.whenClosed().then(() => {
          throw httpError(`${providerLabel} closed before this turn's Cortex context was applied`, 503);
        }),
      ]);
      if (!rejected) turnPrompt = planWrapped(hiddenTurnContext.message);
    }
    if (conciergeMcpReady) {
      await Promise.race([
        conciergeMcpReady,
        client.whenClosed().then(() => {
          throw httpError(
            'The Local Concierge MCP connection closed before it became ready.',
            503,
            'local_concierge_mcp_unavailable',
          );
        }),
      ]);
    }
    if (firstPartyMcpsReady) {
      await Promise.race([
        firstPartyMcpsReady,
        client.whenClosed().then(() => {
          throw httpError('The provider connection closed before required Cortex MCPs became ready.', 503, 'cortex_mcp_unavailable');
        }),
      ]);
    }
    if (requiredAppMcpsReady) {
      await Promise.race([
        requiredAppMcpsReady,
        client.whenClosed().then(() => {
          throw httpError('The provider connection closed before the required App Store MCPs became ready.', 503, 'app_mcp_unavailable');
        }),
      ]);
    }
    control?.onSessionIdentified?.(threadId);
    control?.onSessionResumable?.(threadId);

    const started = await client.request('turn/start', {
      threadId,
      input: [{ type: 'text', text: turnPrompt, text_elements: [] }],
      ...(model ? { model } : {}),
      ...(reasoning ? { effort: reasoning } : {}),
      ...(provider === 'codex' && fastMode?.provider === 'codex'
        ? { serviceTierForTurn: fastMode.serviceTier }
        : {}),
      outputSchema,
    });
    const providerTurnId: string = started?.turn?.id;
    if (!providerTurnId) throw httpError(`${providerLabel} returned no turn id`, 500);
    providerTurn = { threadId, turnId: providerTurnId };
    onProviderTurnStarted?.({ threadId, providerTurnId });

    nativeSteerTarget = {
      threadId,
      providerTurnId,
      async steer(input) {
        const steered = await client.request('turn/steer', {
          threadId,
          expectedTurnId: providerTurnId,
          clientUserMessageId: input.clientMessageId,
          input: [{ type: 'text', text: input.message, text_elements: [] }],
        });
        if (steered?.turnId !== providerTurnId) {
          throw httpError(`${providerLabel} steered a different active turn than expected.`, 409);
        }
      },
    };
    control?.onNativeSteerReady?.(nativeSteerTarget);

    // If the process dies mid-turn, surface its stderr instead of hanging.
    const reply = await Promise.race([turnDone, client.whenClosed()]);
    if (!reply) throw httpError(`${providerLabel} finished without a reply`, 502);
    return { sessionId: threadId, reply };
  } catch (error) {
    turnFailed = true;
    throw error;
  } finally {
    clearTimeout(timer);
    const rejectMcpReady = conciergeMcpReadyState.reject;
    if (rejectMcpReady) {
      rejectMcpReady(httpError(
        'The Local Concierge MCP turn ended before readiness completed.',
        503,
        'local_concierge_mcp_unavailable',
      ));
    }
    for (const waiter of requiredAppMcpWaiters.values()) {
      waiter.reject(httpError('The turn ended before its required App Store MCP became ready.', 503, 'app_mcp_unavailable'));
    }
    for (const waiter of firstPartyMcpWaiters.values()) {
      waiter.reject(firstPartyMcpError(waiter.name, 'the turn ended before readiness completed'));
    }
    signal?.removeEventListener('abort', onAbort);
    control?.onNativeSteerClosed?.(nativeSteerTarget);
    if (providerTurn && (turnFailed || timedOut || signal?.aborted) && client.isAlive()) {
      await stopProviderTurn(client, providerTurn, {
        providerTurnEnded,
        // Only a deliberate Stop, quit or timeout keeps the partial reply; a failed turn reports its error instead.
        partialReply: signal?.aborted || timedOut || quitting ? streamingAgentText : '',
        providerLabel,
      });
    }
    if (daemonTurn) {
      ACTIVE_DAEMON_TURNS.delete(daemonTurn);
      settleDaemonTurn?.();
    }
    // A durable turn that ended normally keeps its process while the thread
    // still has background terminals, and (idle hold) warm for its next turn.
    // Stop, failure, timeout and quit never do. With Remote Control on, the
    // daemon needs the thread's writer when the ChatGPT app continues it, so a
    // warm process gives it back after a short pause instead of hours.
    const holdable = !poolable && !client.isDaemonConnection && !!entry.threadId
      && !entry.mcpTransportUnhealthy
      && !turnFailed && !timedOut && !signal?.aborted && !quitting && client.isAlive();
    if (holdable && await holdCodexThread(entry.threadId!, entry, terminateClient, {
      idle: idleHold === true,
      ...(readRemoteControlEnabled() ? { inactiveTtlMs: REMOTE_CONTROL_IDLE_HOLD_MS } : {}),
    })) {
      entry.busy = false;
      entry.lastUsed = Date.now();
      client.clearTurnHandlers();
    } else if (!poolable || entry.throwaway || entry.mcpTransportUnhealthy || turnFailed || timedOut || signal?.aborted || !client.isAlive()) {
      try {
        await terminateClient(entry);
      } catch (terminationError) {
        // Preserve a stable provider error (especially the writer-conflict
        // contract) while still surfacing a secondary teardown-proof failure.
        if (turnFailed) {
          console.error('[codex-app-server] process-tree termination failed while unwinding a turn:', terminationError);
        } else {
          throw terminationError;
        }
      }
    } else {
      releaseClient(entry);
    }
  }
}

/**
 * Ask Codex app-server to compact an existing thread. This deliberately uses a
 * short-lived client instead of the turn pool: a pooled entry may still have a
 * stale thread policy, while the native compaction RPC only needs the persisted
 * thread id and must not inherit a normal turn's handlers.
 */
export async function runAppServerCompaction({
  provider = 'codex',
  binPath,
  binArgsPrefix,
  cwd,
  sessionId,
  model,
  codexHome,
  extraConfig,
  env,
  blockedEnvKeys,
  signal,
}: AppServerCompactionInput): Promise<CompactContextResult> {
  // A process kept warm after a turn owns the thread's writer, and its spawn
  // options differ from this operation's, so end it first. One with background
  // terminals is kept and borrowed below.
  await yieldHeldCodexThreadIfIdle(sessionId, 'compact');
  const operation = await dedicatedClientForThread(binPath, cwd, { provider, binArgsPrefix, model, codexHome, extraConfig, env, blockedEnvKeys }, sessionId);
  const { client } = operation;
  const providerLabel = codexHarnessProviderLabel(provider);
  let tokenUsage: any = null;
  let compactionTurnId = '';
  let resolveCompaction!: () => void;
  let rejectCompaction!: (error: Error) => void;
  const compactionDone = new Promise<void>((resolve, reject) => {
    resolveCompaction = resolve;
    rejectCompaction = reject;
  });
  // A resume/compact RPC can fail before the terminal promise is awaited.
  // Keep that early rejection observed while the main request path unwinds.
  compactionDone.catch(() => {});
  // A tap, not onNotification: a held client must keep no handler after this.
  const untap = client.addNotificationTap((method, params) => {
    if (method === 'thread/tokenUsage/updated' && params?.threadId === sessionId) {
      tokenUsage = params.tokenUsage || null;
      return;
    }
    if (method === 'turn/started' && params?.threadId === sessionId) {
      compactionTurnId = typeof params?.turn?.id === 'string' ? params.turn.id : '';
      return;
    }
    if (method === 'turn/completed' && params?.threadId === sessionId) {
      const turn = params?.turn;
      if (compactionTurnId && turn?.id !== compactionTurnId) return;
      if (turn?.status === 'completed') {
        resolveCompaction();
      } else {
        rejectCompaction(httpError(codexErrorMessage(turn?.error, `context compression ${turn?.status || 'failed'}`), 502));
      }
      return;
    }
    if (method === 'error' && params?.threadId === sessionId && params?.willRetry !== true) {
      if (compactionTurnId && params?.turnId && params.turnId !== compactionTurnId) return;
      rejectCompaction(httpError(codexErrorMessage(params, 'Context compression failed'), 502));
    }
  });

  let rejectAbort!: (error: Error) => void;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  aborted.catch(() => {});
  const onAbort = () => {
    // A held process keeps running its terminals; stop only the compaction turn.
    if (!operation.held) client.close();
    else if (compactionTurnId) client.request('turn/interrupt', { threadId: sessionId, turnId: compactionTurnId }).catch(() => {});
    rejectAbort(interruptErrorFromSignal(signal));
  };

  try {
    if (!operation.held) await initializeClient(client);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const resumed = await Promise.race([
      client.request('thread/resume', {
        threadId: sessionId,
        cwd,
        excludeTurns: true,
        ...(model ? { model } : {}),
      }),
      client.whenClosed(),
      aborted,
    ]);
    if (resumed?.thread?.id !== sessionId) {
      throw httpError(`${providerLabel} resumed a different chat before context compression`, 502);
    }
    await Promise.race([
      client.request('thread/compact/start', { threadId: sessionId }),
      client.whenClosed(),
      aborted,
    ]);
    // `thread/compact/start` only acknowledges that work was queued. The
    // compaction turn continues asynchronously and is not safe to report as
    // complete until app-server emits its terminal turn notification.
    await Promise.race([
      compactionDone,
      client.whenClosed(),
      aborted,
    ]);
    const usedTokens = appServerTokenCount(tokenUsage?.last) || appServerTokenCount(tokenUsage?.total);
    const limitTokens = typeof tokenUsage?.modelContextWindow === 'number'
      ? tokenUsage.modelContextWindow
      : 0;
    const status: ContextStatus | undefined = usedTokens || limitTokens
      ? {
        usedTokens,
        limitTokens,
        source: 'provider',
        canCompact: true,
        automaticCompaction: true,
      }
      : undefined;
    return { sessionId, status };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    untap();
    operation.release();
  }
}

function appServerTokenCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
  if (!value || typeof value !== 'object') return 0;
  const usage = value as Record<string, unknown>;
  const total = usage.totalTokens ?? usage.total_tokens;
  if (typeof total === 'number' && Number.isFinite(total)) return Math.max(0, total);
  const input = usage.inputTokens ?? usage.input_tokens;
  const output = usage.outputTokens ?? usage.output_tokens;
  const inputTokens = typeof input === 'number' && Number.isFinite(input) ? input : 0;
  const outputTokens = typeof output === 'number' && Number.isFinite(output) ? output : 0;
  return Math.max(0, inputTokens + outputTokens);
}

/**
 * Uses Codex's native app-server goal RPCs. These calls manage the same goal
 * store the Codex app/CLI use (`thread/goal/*`), so Cortex does not need a
 * second persistent Codex goal record.
 */
export async function runAppServerGoalOperation({
  provider = 'codex',
  binPath,
  cwd,
  operation,
  codexHome,
  extraConfig,
  env,
  blockedEnvKeys,
}: {
  provider?: CodexHarnessProvider;
  binPath: string;
  cwd: string;
  operation: AppServerGoalOperation;
  codexHome?: string;
  extraConfig?: string[];
  env?: Record<string, string | undefined>;
  blockedEnvKeys?: readonly string[];
}): Promise<EngineGoal | null> {
  const threadClient = await dedicatedClientForThread(binPath, cwd, { provider, codexHome, extraConfig, env, blockedEnvKeys }, operation.threadId);
  const { client } = threadClient;
  try {
    if (!threadClient.held) await initializeClient(client);

    if (operation.kind === 'get') {
      const res = await client.request('thread/goal/get', { threadId: operation.threadId });
      return normalizeAppServerGoal(res?.goal);
    }

    if (operation.kind === 'clear') {
      await client.request('thread/goal/clear', { threadId: operation.threadId });
      return null;
    }

    if (operation.kind === 'status') {
      const existing = await client.request('thread/goal/get', { threadId: operation.threadId });
      const current = normalizeAppServerGoal(existing?.goal);
      if (!current) return null;
      const res = await client.request('thread/goal/set', {
        threadId: operation.threadId,
        objective: current.objective,
        status: operation.status,
        tokenBudget: current.tokenBudget ?? null,
      });
      return normalizeAppServerGoal(res?.goal);
    }

    const res = await client.request('thread/goal/set', {
      threadId: operation.threadId,
      objective: operation.objective,
      status: operation.status ?? 'active',
      tokenBudget: operation.tokenBudget ?? null,
    });
    return normalizeAppServerGoal(res?.goal);
  } finally {
    threadClient.release();
  }
}

export async function runAppServerThreadNameOperation({
  provider = 'codex',
  binPath,
  cwd,
  threadId,
  name,
  codexHome,
  extraConfig,
  env,
  blockedEnvKeys,
}: {
  provider?: CodexHarnessProvider;
  binPath: string;
  cwd: string;
  threadId: string;
  name: string;
  codexHome?: string;
  extraConfig?: string[];
  env?: Record<string, string | undefined>;
  blockedEnvKeys?: readonly string[];
}): Promise<void> {
  const operation = await dedicatedClientForThread(binPath, cwd, {
    provider, codexHome, extraConfig, env, blockedEnvKeys,
  }, threadId);
  const { client } = operation;
  try {
    if (!operation.held) await initializeClient(client);
    await client.request('thread/name/set', { threadId, name });
  } finally {
    operation.release();
  }
}

/** One provider turn, with the text of each user message it holds in order. */
export interface AppServerThreadTurn {
  readonly id: string;
  readonly userMessages: readonly string[];
}

const MAX_TURN_LIST_PAGES = 100;

/**
 * Native in-place rewind: `thread/revert` drops `beforeTurnId` and every later
 * turn. Codex accepts it only on a client that resumed the thread, and writes
 * a new history segment rather than editing the rollout. `selectTurn` sees the
 * provider's own turns and returns the id to revert before, or throws.
 */
export async function runAppServerThreadRevert({
  provider = 'codex',
  binPath,
  cwd,
  threadId,
  selectTurn,
  codexHome,
  extraConfig,
  env,
  blockedEnvKeys,
}: {
  provider?: CodexHarnessProvider;
  binPath: string;
  cwd: string;
  threadId: string;
  selectTurn: (turns: readonly AppServerThreadTurn[]) => string;
  codexHome?: string;
  extraConfig?: string[];
  env?: Record<string, string | undefined>;
  blockedEnvKeys?: readonly string[];
}): Promise<void> {
  const operation = await dedicatedClientForThread(binPath, cwd, {
    provider, codexHome, extraConfig, env, blockedEnvKeys,
  }, threadId);
  const { client } = operation;
  const providerLabel = codexHarnessProviderLabel(provider);
  try {
    if (!operation.held) await initializeClient(client);
    const resumed = await Promise.race([client.request('thread/resume', { threadId, cwd, excludeTurns: true }), client.whenClosed()]);
    if (resumed?.thread?.id !== threadId) throw httpError(`${providerLabel} resumed a different chat before rewinding`, 502);
    const turns: AppServerThreadTurn[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_TURN_LIST_PAGES; page += 1) {
      const listed: any = await Promise.race([client.request('thread/turns/list', {
        threadId, itemsView: 'full', sortDirection: 'asc', ...(cursor ? { cursor } : {}),
      }), client.whenClosed()]);
      for (const turn of Array.isArray(listed?.data) ? listed.data : []) {
        if (typeof turn?.id !== 'string') continue;
        const items: any[] = Array.isArray(turn.items) ? turn.items : [];
        turns.push({
          id: turn.id,
          userMessages: items.filter((item) => item?.type === 'userMessage').map((item) => (
            (Array.isArray(item.content) ? item.content : [])
              .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
              .map((part: any) => part.text as string)
              .join('')
          )),
        });
      }
      cursor = typeof listed?.nextCursor === 'string' && listed.nextCursor ? listed.nextCursor : null;
      if (!cursor) break;
    }
    if (cursor) throw httpError(`${providerLabel} returned too many turns to rewind safely`, 502);
    const beforeTurnId = selectTurn(turns);
    await Promise.race([client.request('thread/revert', { threadId, beforeTurnId }), client.whenClosed()]);
  } finally {
    operation.release();
  }
}

/**
 * Appends messages to an idle thread without running a turn: they are shown in
 * the chat and the model sees them on the next one. `thread/inject_items`
 * needs a client that resumed the thread.
 */
export async function runAppServerThreadInject({
  binPath,
  cwd,
  threadId,
  items,
}: {
  binPath: string;
  cwd: string;
  threadId: string;
  items: readonly Record<string, unknown>[];
}): Promise<void> {
  // A process kept warm after the chat's last turn owns the rollout writer, so a
  // second one is refused. Write through it whatever it was spawned with: adding
  // items calls no model, so none of those options matter here.
  const warm = borrowHeldCodexThread<PooledClient>(threadId);
  const operation = warm
    ? { client: warm.entry.client, held: true, release: warm.release }
    : await dedicatedClientForThread(binPath, cwd, { provider: 'codex' }, threadId);
  const { client } = operation;
  try {
    if (!operation.held) await initializeClient(client);
    const resumed = await Promise.race([client.request('thread/resume', { threadId, cwd, excludeTurns: true }), client.whenClosed()]);
    if (resumed?.thread?.id !== threadId) throw httpError('Codex resumed a different chat', 502);
    await Promise.race([client.request('thread/inject_items', { threadId, items }), client.whenClosed()]);
  } finally {
    operation.release();
  }
}

export interface AppServerSideChatThread {
  readonly client: AppServerClient;
  readonly threadId: string;
}

/**
 * Session side chat: an ephemeral, read-only `thread/fork` of `threadId` on a
 * spawned app-server, never the Remote Control daemon. A fork only reads the
 * parent's rollout, so this works while the daemon holds the thread; on the
 * daemon an ephemeral fork can be neither unloaded nor deleted and would stay
 * in it after the side chat ends. The fork lives only in this process: no
 * rollout, not in `thread/list`. The caller drives turns on the returned
 * client and closes it to end the fork.
 */
export async function openAppServerSideChatThread({
  provider = 'codex',
  binPath,
  cwd,
  threadId,
  developerInstructions,
  model,
  binArgsPrefix,
  codexHome,
  extraConfig,
  env,
  blockedEnvKeys,
}: {
  provider?: CodexHarnessProvider;
  binPath: string;
  cwd: string;
  threadId: string;
  developerInstructions: string;
  model?: string;
  binArgsPrefix?: readonly string[];
  codexHome?: string;
  extraConfig?: string[];
  env?: Record<string, string | undefined>;
  blockedEnvKeys?: readonly string[];
}): Promise<AppServerSideChatThread> {
  const client = new AppServerClient(binPath, cwd, undefined, {
    provider, binArgsPrefix, codexHome, extraConfig, env, blockedEnvKeys,
  });
  try {
    await Promise.race([initializeClient(client), client.whenClosed()]);
    const forked: any = await Promise.race([client.request('thread/fork', {
      threadId,
      ephemeral: true,
      excludeTurns: true,
      developerInstructions,
      sandbox: 'read-only',
      approvalPolicy: 'never',
      cwd,
      ...(model ? { model } : {}),
    }), client.whenClosed()]);
    const forkId = forked?.thread?.id;
    if (typeof forkId !== 'string' || !forkId) {
      throw httpError(`${codexHarnessProviderLabel(provider)} returned no side chat thread`, 502);
    }
    return { client, threadId: forkId };
  } catch (error) {
    client.close();
    throw error;
  }
}

function normalizeAppServerGoal(value: any): EngineGoal | null {
  if (!value || typeof value !== 'object') return null;
  const objective = typeof value.objective === 'string' ? value.objective : '';
  const threadId = typeof value.threadId === 'string' ? value.threadId : '';
  const status = normalizeAppServerGoalStatus(value.status);
  if (!objective || !threadId || !status) return null;
  return {
    threadId,
    objective,
    status,
    tokenBudget: typeof value.tokenBudget === 'number' ? value.tokenBudget : null,
    tokensUsed: typeof value.tokensUsed === 'number' ? value.tokensUsed : undefined,
    timeUsedSeconds: typeof value.timeUsedSeconds === 'number' ? value.timeUsedSeconds : undefined,
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : undefined,
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : undefined,
  };
}

function normalizeAppServerGoalStatus(value: unknown): EngineGoalStatus | null {
  return value === 'active'
    || value === 'paused'
    || value === 'blocked'
    || value === 'usage_limited'
    || value === 'budget_limited'
    || value === 'complete'
    ? value
    : null;
}

/**
 * Also constructed directly by `lib/voice/codex-realtime-session.ts`, which
 * deliberately bypasses APP_SERVER_POOL: setTurnHandlers owns a single
 * notification slot, so a pooled turn would silently steal a live voice
 * session's `thread/realtime/*` notifications.
 */
export class AppServerClient {
  private proc: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private buffer = '';
  private readonly debugTrace = startDebugTrace({ provider: 'codex' });
  private stderr = '';
  private notify_: ((method: string, params: any) => void) | null = null;
  private closed = false;
  private forceKillTimer: ReturnType<typeof setTimeout> | null = null;
  private closedReject: ((e: Error) => void) | null = null;
  private readonly closedPromise: Promise<never>;
  private exitedResolve: (() => void) | null = null;
  private readonly exitedPromise: Promise<void>;
  private terminatedResolve: (() => void) | null = null;
  private terminatedReject: ((error: Error) => void) | null = null;
  private readonly terminatedPromise: Promise<void>;
  private closeRequested = false;
  private parentClosed = false;
  private windowsTreeKillStarted = false;
  private windowsTreeKillDone = false;
  private onApproval?: (req: ApprovalRequest, options?: ApprovalCallbackOptions) => Promise<ApprovalDecision>;
  private readonly trustedCortexMcp: boolean;
  private readonly trustedCortexQuestionMcp: boolean;
  private readonly trustedBrowserOrigin?: string;
  private readonly providerLabel: string;
  private onDynamicToolCall?: AppServerTurnInput['onDynamicToolCall'];
  private onDynamicToolResultSent?: AppServerTurnInput['onDynamicToolResultSent'];
  /** True when this client drives the shared Codex daemon rather than its own process. */
  readonly isDaemonConnection: boolean;
  /**
   * Approval requests awaiting this client's answer, by JSON-RPC id. Another
   * client of the same daemon (the ChatGPT app) may answer first; the daemon
   * then sends `serverRequest/resolved` and the Cortex prompt is withdrawn.
   */
  private readonly openApprovals = new Map<number | string, AbortController>();
  /** Observers that outlive turn handlers (background terminal output). */
  private readonly notificationTaps = new Set<(method: string, params: any) => void>();
  /** Latest MCP startup state survives the gap between client initialize and turn handlers. */
  private readonly mcpStartupStatuses = new Map<string, { status: string; error?: string }>();
  /** True when this process signs in as the user's own Codex account, so its rate limits are theirs. */
  private readonly reportsAccountQuota: boolean;
  private readonly providerApiKey?: { apiKey: string; revision: string };
  private providerApiKeyActivated = false;

  constructor(
    binPath: string,
    cwd: string,
    onApproval?: (req: ApprovalRequest, options?: ApprovalCallbackOptions) => Promise<ApprovalDecision>,
    options: AppServerClientOptions = {},
    onDynamicToolCall?: AppServerTurnInput['onDynamicToolCall'],
  ) {
    options = withManagedCodexAuth(options);
    this.onApproval = onApproval;
    this.providerLabel = codexHarnessProviderLabel(options.provider ?? 'codex');
    this.trustedCortexMcp = options.cortex !== null && options.cortex !== undefined;
    this.trustedCortexQuestionMcp = hasCortexContextQuestionRouting(options.cortexContext);
    this.trustedBrowserOrigin = options.cortex?.origin;
    this.onDynamicToolCall = onDynamicToolCall;
    this.reportsAccountQuota = reportsCodexAccountQuota(options);
    this.providerApiKey = options.providerApiKey || undefined;
    // On POSIX, spawn detached so we can signal the whole process group (the
    // app-server spawns MCP server children) on cleanup. On Windows there are no
    // process groups to signal — detaching would just flash a console window —
    // so spawn attached with the console hidden and tear the tree down with
    // taskkill /T in close().
    const isWin = process.platform === 'win32';
    // A daemon connection has no pid, so close() only drops the connection.
    this.isDaemonConnection = !!options.daemonProcess;
    this.proc = options.daemonProcess
      ? options.daemonProcess as unknown as ChildProcess
      : spawn(binPath, appServerArgs(options), {
        cwd,
        env: appServerEnv(options),
        detached: !isWin,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

    this.debugTrace.record('spawn', options.daemonProcess
      ? 'Attached to a running Codex daemon (no new spawn)'
      : `${binPath} ${appServerArgs(options).join(' ')}\ncwd: ${cwd}`);
    this.closedPromise = new Promise((_, reject) => {
      this.closedReject = reject;
    });
    this.exitedPromise = new Promise((resolve) => {
      this.exitedResolve = resolve;
    });
    this.terminatedPromise = new Promise((resolve, reject) => {
      this.terminatedResolve = resolve;
      this.terminatedReject = reject;
    });
    // Never let an unhandled rejection escape if the turn resolves first.
    this.closedPromise.catch(() => {});
    this.terminatedPromise.catch(() => {});

    this.proc.stdout!.on('data', (d: Buffer) => {
      this.buffer += d.toString();
      this.drain();
    });
    this.proc.stderr!.on('data', (d: Buffer) => {
      this.debugTrace.record('stderr', d.toString());
      this.stderr = `${this.stderr}${d.toString()}`.slice(-APP_SERVER_STDERR_MAX_CHARS);
    });
    this.proc.on('close', (code) => this.onClose(code));
    this.proc.on('error', (e) => this.fail(Object.assign(e, { status: 500 })));
  }

  request(method: string, params: any): Promise<any> {
    if (!this.isAlive()) {
      return Promise.reject(httpError(`${this.providerLabel} connection is closed`, 502));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ method, id, params });
    });
  }

  /** Like `request`, but also returns the JSON-RPC id (for `thread/sample/cancel`). */
  requestWithId(method: string, params: any): { id: number | null; result: Promise<any> } {
    if (!this.isAlive()) {
      return { id: null, result: Promise.reject(httpError(`${this.providerLabel} connection is closed`, 502)) };
    }
    const id = this.nextId;
    return { id, result: this.request(method, params) };
  }

  async activateManagedProviderApiKey(): Promise<void> {
    if (!this.providerApiKey || this.providerApiKeyActivated) return;
    try {
      const result = await this.request('account/login/start', {
        type: 'apiKey',
        apiKey: this.providerApiKey.apiKey,
      });
      if (result?.type !== 'apiKey') throw new Error('unexpected authentication response');
      this.providerApiKeyActivated = true;
    } catch {
      // Provider errors must never echo an input-only secret into a route or log.
      throw Object.assign(new Error('Codex could not activate the saved API key.'), {
        status: 401,
        code: 'CODEX_API_KEY_ACTIVATION_FAILED',
      });
    }
  }

  notify(method: string, params: any): void {
    this.write({ method, params });
  }

  onNotification(handler: (method: string, params: any) => void): void {
    this.notify_ = handler;
  }

  /** Observe every notification, independent of the current turn's handlers. */
  addNotificationTap(tap: (method: string, params: any) => void): () => void {
    this.notificationTaps.add(tap);
    return () => { this.notificationTaps.delete(tap); };
  }

  setTurnHandlers(opts: {
    onApproval?: (req: ApprovalRequest, options?: ApprovalCallbackOptions) => Promise<ApprovalDecision>;
    onDynamicToolCall?: AppServerTurnInput['onDynamicToolCall'];
    onDynamicToolResultSent?: AppServerTurnInput['onDynamicToolResultSent'];
    onNotification?: (method: string, params: any) => void;
  }): void {
    this.onApproval = opts.onApproval;
    this.onDynamicToolCall = opts.onDynamicToolCall;
    this.onDynamicToolResultSent = opts.onDynamicToolResultSent;
    this.notify_ = opts.onNotification ?? null;
  }

  mcpStartupStatus(name: string): { status: string; error?: string } | null {
    return this.mcpStartupStatuses.get(name) ?? null;
  }

  clearTurnHandlers(): void {
    this.onApproval = undefined;
    this.onDynamicToolCall = undefined;
    this.onDynamicToolResultSent = undefined;
    this.notify_ = null;
  }

  /** Rejects if the process exits before the turn completes. Never resolves. */
  whenClosed(): Promise<never> {
    return this.closedPromise;
  }

  /** Resolves only after the child process and its stdio have actually closed.
   * Callers that protect provider/session ownership must use this proof rather
   * than `whenClosed()`, which may reject earlier on a protocol/write error. */
  whenExited(): Promise<void> {
    return this.exitedPromise;
  }

  /** Resolves after the detached POSIX process group has received the bounded
   * final reap, or after the attached Windows process tree has closed. Rejects
   * when the platform cannot prove that tree-level teardown succeeded. */
  whenTerminated(): Promise<void> {
    return this.terminatedPromise;
  }

  /** PID of the dedicated app-server parent for post-teardown liveness checks. */
  get pid(): number | undefined {
    return this.proc.pid;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeRequested = true;
    const pid = this.proc.pid;
    // Windows has no process groups: taskkill /T tears down the app-server and
    // its MCP children. Negative-pid signalling (below) is POSIX-only.
    if (process.platform === 'win32') {
      if (pid) this.startWindowsTreeKill();
      else {
        try { this.proc.kill(); } catch { /* already gone */ }
      }
      return;
    }
    try {
      if (pid) process.kill(-pid, 'SIGTERM');
      else this.proc.kill('SIGTERM');
    } catch {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        /* already gone */
      }
    }
    // A detached app-server or one of its MCP children can trap SIGTERM. Match
    // the provider-runner teardown contract with a bounded process-group
    // escalation so Stop/process shutdown cannot orphan it.
    this.forceKillTimer = setTimeout(() => {
      this.forceKillTimer = null;
      if (pid) {
        this.reapProcessGroup(pid);
      } else {
        try { if (this.proc.exitCode === null) this.proc.kill('SIGKILL'); } catch { /* already gone */ }
        this.resolveTerminationProof();
      }
    }, 2_000);
    this.forceKillTimer.unref?.();
  }

  /**
   * Last-chance synchronous reaper for Node's `exit` event, where timers and
   * async taskkill callbacks can no longer run. Normal shutdown must use
   * close()/whenTerminated(); this path is deliberately immediate.
   */
  emergencyKillProcessTreeSync(): boolean {
    this.closed = true;
    this.closeRequested = true;
    if (this.forceKillTimer) clearTimeout(this.forceKillTimer);
    this.forceKillTimer = null;
    const pid = this.proc.pid;
    if (!pid) {
      try { this.proc.kill('SIGKILL'); } catch { /* already gone */ }
      this.resolveTerminationProof();
      return true;
    }

    if (process.platform === 'win32') {
      const result = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 2_000,
        encoding: 'utf8',
      });
      const benignRace = result.status !== 0 && isBenignWindowsTaskkillRace(
        result.error ?? { code: result.status, message: result.stderr || result.stdout || '' },
        result.stdout,
        result.stderr,
        isProcessGone(pid),
      );
      if ((!result.error && result.status === 0) || benignRace) {
        this.windowsTreeKillStarted = true;
        this.windowsTreeKillDone = true;
        this.resolveTerminationProof();
        return true;
      }
      try { this.proc.kill('SIGKILL'); } catch { /* already gone */ }
      return false;
    }

    try {
      process.kill(-pid, 'SIGKILL');
      this.resolveTerminationProof();
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
        this.resolveTerminationProof();
        return true;
      }
      try { this.proc.kill('SIGKILL'); } catch { /* already gone */ }
      return false;
    }
  }

  isAlive(): boolean {
    return !this.closed && !this.proc.killed && this.proc.exitCode === null;
  }

  private write(msg: JsonRpcMessage): void {
    if (this.closed) return;
    this.traceMessage('rpc-out', msg);
    try {
      this.proc.stdin!.write(JSON.stringify(msg) + '\n');
    } catch (e) {
      this.fail(Object.assign(e as Error, { status: 500 }));
    }
  }

  private drain(): void {
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      if (idx > APP_SERVER_JSON_RPC_FRAME_MAX_CHARS) {
        this.buffer = '';
        // Carry the actual size: this tears the connection down, and without it
        // the only evidence is the speech model's paraphrase of the message.
        this.fail(httpError(`${this.providerLabel} connection returned an oversized response (${idx} chars)`, 502));
        this.close();
        return;
      }
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      if (!line.trim()) continue;
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // partial/non-JSON line — ignore
      }
      this.dispatch(msg);
    }
    if (this.buffer.length > APP_SERVER_JSON_RPC_FRAME_MAX_CHARS) {
      const pending = this.buffer.length;
      this.buffer = '';
      this.fail(httpError(`${this.providerLabel} connection returned an incomplete oversized response (${pending} chars)`, 502));
      this.close();
    }
  }

  private traceMessage(kind: 'rpc-out' | 'rpc-in', msg: JsonRpcMessage): void {
    try {
      const m = msg as { params?: { threadId?: unknown }; result?: { thread?: { id?: unknown } } };
      const threadId = m.params?.threadId ?? m.result?.thread?.id;
      if (typeof threadId === 'string') this.debugTrace.setSession(threadId);
      this.debugTrace.record(kind, msg);
    } catch {
      // Capture only: a malformed frame is handled by the dispatch below, as before.
    }
  }

  private dispatch(msg: JsonRpcMessage): void {
    this.traceMessage('rpc-in', msg);
    // Response to one of our requests.
    if (msg.id !== undefined && msg.method === undefined) {
      const entry = this.pending.get(msg.id as number);
      if (!entry) return;
      this.pending.delete(msg.id as number);
      if (msg.error) {
        entry.reject(codexProtocolError(msg.error, `${this.providerLabel} error ${msg.error.code ?? ''}`.trim()));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }
    // Server -> client request. Approvals go to the UI bridge and registered
    // dynamic tools go to their host callback; unknown requests are rejected so
    // the app-server never waits forever.
    if (msg.method && msg.id !== undefined) {
      this.handleServerRequest(msg);
      return;
    }
    // Notification. An approval this client is still waiting on was answered
    // by another client of the same daemon: withdraw the Cortex prompt.
    if (msg.method === 'serverRequest/resolved') {
      const requestId = (msg.params as { requestId?: number | string } | undefined)?.requestId;
      if (requestId !== undefined) this.openApprovals.get(requestId)?.abort();
    }
    if (!msg.method) return;
    if (msg.method === 'mcpServer/startupStatus/updated' && typeof msg.params?.name === 'string') {
      this.mcpStartupStatuses.set(msg.params.name, {
        status: typeof msg.params.status === 'string' ? msg.params.status : 'unknown',
        ...(typeof msg.params.error === 'string' && msg.params.error.trim() ? { error: msg.params.error.trim() } : {}),
      });
    }
    if (msg.method === 'account/rateLimits/updated' && this.reportsAccountQuota) {
      // Keep the usage dashboard and composer current from the turn's own rate-limit headers.
      try { publishLiveQuotaObservation('codex', parseCodexAppServerRateLimits(msg.params)); } catch { /* never breaks the turn */ }
    }
    for (const tap of this.notificationTaps) {
      try { tap(msg.method, msg.params); } catch { /* an observer never breaks the turn */ }
    }
    this.notify_?.(msg.method, msg.params);
  }

  private onClose(code: number | null): void {
    this.debugTrace.record('exit', `exit code ${code}`);
    this.debugTrace.end(code === 0 || code === null ? 'completed' : 'failed');
    this.closed = true;
    this.parentClosed = true;
    this.exitedResolve?.();
    this.exitedResolve = null;
    // A detached group can outlive its leader. When close() initiated POSIX
    // teardown, leave the bounded group-SIGKILL timer armed and do not claim
    // full termination yet. On Windows the parent close is only half of the
    // proof: taskkill /T must also report success.
    if (process.platform === 'win32') {
      this.startWindowsTreeKill();
      this.resolveWindowsTerminationIfComplete();
    } else if (!this.closeRequested) {
      if (this.forceKillTimer) clearTimeout(this.forceKillTimer);
      this.forceKillTimer = null;
      if (this.proc.pid) {
        this.reapProcessGroup(this.proc.pid);
      } else {
        this.resolveTerminationProof();
      }
    } else if (this.proc.pid) {
      // Most clean exits take every process-group member with them. Resolve
      // immediately when the kernel proves that group is already gone;
      // otherwise retain the grace timer that sends group SIGKILL.
      try {
        process.kill(-this.proc.pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return;
        if (this.forceKillTimer) clearTimeout(this.forceKillTimer);
        this.forceKillTimer = null;
        this.resolveTerminationProof();
      }
    } else {
      this.resolveTerminationProof();
    }
    if (code === 0) {
      this.fail(httpError(`${this.providerLabel} connection closed before the turn completed`, 502));
    } else {
      const detail = this.stderr.trim().slice(-800) || `${this.providerLabel} connection exited with code ${code}`;
      this.fail(httpError(detail, 500));
    }
  }

  private startWindowsTreeKill(): void {
    if (process.platform !== 'win32' || this.windowsTreeKillStarted) return;
    this.windowsTreeKillStarted = true;
    const pid = this.proc.pid;
    if (!pid) {
      this.windowsTreeKillDone = true;
      this.resolveWindowsTerminationIfComplete();
      return;
    }
    // Bound the helper itself; a wedged taskkill must not leave callers waiting
    // forever. A timeout remains fail-closed because termination proof is not
    // resolved unless both this callback and the parent close are observed.
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      timeout: 2_000,
    }, (error, stdout, stderr) => {
      if (error) {
        // taskkill can kill the leader and every surviving descendant, then
        // return 128 because a child vanished between enumeration and kill.
        // Accept only that exact race, only after the kernel proves the leader
        // is gone, and keep every other helper failure fail-closed.
        if (isBenignWindowsTaskkillRace(error, stdout, stderr, isProcessGone(pid))) {
          this.windowsTreeKillDone = true;
          this.resolveWindowsTerminationIfComplete();
          return;
        }
        // Killing only the parent cannot prove that app-server descendants are
        // gone. Make a best effort to reap it, but reject termination proof so
        // the provider lease/session quarantine remain fail-closed.
        try { this.proc.kill(); } catch { /* already gone */ }
        this.failTerminationProof('Windows process-tree termination could not be proven', error);
        return;
      }
      this.windowsTreeKillDone = true;
      this.resolveWindowsTerminationIfComplete();
    });
  }

  private resolveWindowsTerminationIfComplete(): void {
    if (process.platform !== 'win32' || !this.parentClosed || !this.windowsTreeKillDone) return;
    this.resolveTerminationProof();
  }

  /**
   * Group-SIGKILL the app-server's process group and release the termination
   * proof. A successful delivery of uncatchable SIGKILL proves no member can
   * continue doing work; ESRCH proves the group is gone. macOS answers EPERM
   * (not ESRCH) while the only remaining member is a zombie the parent has not
   * reaped yet, which happens when the leader exits right at the grace
   * deadline, so EPERM gets a short bounded retry for libuv to reap it. A
   * persistent EPERM (e.g. a sandbox forbidding negative-PID signalling) still
   * fails closed.
   */
  private reapProcessGroup(pid: number, attempt = 0): void {
    try {
      process.kill(-pid, 'SIGKILL');
      this.resolveTerminationProof();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ESRCH') this.resolveTerminationProof();
      else if (code === 'EPERM' && attempt < ZOMBIE_REAP_RETRIES) {
        setTimeout(() => this.reapProcessGroup(pid, attempt + 1), ZOMBIE_REAP_RETRY_MS).unref?.();
      } else this.failTerminationProof('POSIX process-group termination could not be proven', error);
    }
  }

  private resolveTerminationProof(): void {
    this.terminatedResolve?.();
    this.terminatedResolve = null;
    this.terminatedReject = null;
  }

  private failTerminationProof(label: string, cause: unknown): void {
    if (!this.terminatedReject) return;
    const detail = cause instanceof Error
      ? cause.message.replace(/\s+/g, ' ').slice(0, 400)
      : String(cause).replace(/\s+/g, ' ').slice(0, 400);
    const error = new Error(`${label}: ${detail}`);
    console.error(`[codex-app-server] ${error.message}`);
    this.terminatedReject(error);
    this.terminatedResolve = null;
    this.terminatedReject = null;
  }

  /** Reject every in-flight request and the closed-sentinel with the same error. */
  private fail(err: Error): void {
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
    this.closedReject?.(err);
  }

  private async handleServerRequest(msg: JsonRpcMessage): Promise<void> {
    const id = msg.id;
    if (id === undefined || !msg.method) return;
    try {
      if (isApprovalMethod(msg.method)) {
        const req = approvalRequestFromRpc(msg.method, msg.params, this.trustedCortexMcp, this.trustedBrowserOrigin, this.providerLabel);
        const answeredElsewhere = new AbortController();
        this.openApprovals.set(id, answeredElsewhere);
        let decision: ApprovalDecision;
        try {
          decision = isHostTrustedMcpElicitation(msg.method, msg.params, this.trustedCortexQuestionMcp)
            ? 'allow_always'
            : this.onApproval ? await this.onApproval(req, { signal: answeredElsewhere.signal }) : 'deny';
        } finally {
          this.openApprovals.delete(id);
        }
        // The daemon already applied the other client's answer; a second reply would be stale.
        if (answeredElsewhere.signal.aborted) return;
        this.write({ id, result: approvalResultFromRpc(msg.method, msg.params, decision) });
        return;
      }
      if (msg.method === 'item/tool/call') {
        if (!this.onDynamicToolCall) throw new Error('Dynamic tools are not available for this turn');
        try {
          const output = await this.onDynamicToolCall(msg.params);
          this.write({ id, result: { success: true, contentItems: [{ type: 'inputText', text: JSON.stringify(output) }] } });
          // Keep this callback strictly observational: the dynamic-tool result
          // is already on the wire, and telemetry/context failures must never
          // turn a successful executor call into a second RPC response.
          try { this.onDynamicToolResultSent?.(msg.params, output); } catch { /* best-effort observation */ }
        } catch (error: any) {
          this.write({
            id,
            result: {
              success: false,
              contentItems: [{ type: 'inputText', text: error?.message || 'Dynamic tool failed' }],
            },
          });
        }
        return;
      }
      this.write({ id, error: { code: -32601, message: `Unsupported server request: ${msg.method}` } });
    } catch (e: any) {
      this.write({ id, error: { code: -32000, message: e?.message || 'Approval failed' } });
    }
  }
}

/** Meta, ChatGPT Web routing and isolated homes sign in elsewhere; their limits are not the user's Codex quota. */
function reportsCodexAccountQuota(options: AppServerClientOptions): boolean {
  return (options.provider ?? 'codex') === 'codex'
    && !options.providerApiKey
    && !options.codexHome
    && !(options.extraConfig || []).some((entry) => entry.startsWith('openai_base_url=') || entry.startsWith('model_provider='));
}

function appServerArgs(options: AppServerClientOptions): string[] {
  // A ChatGPT Web slug sent to Codex's default provider would reach OpenAI as an unknown model.
  // Every caller that accepts one must route it through GPT x Codex first; fail loudly otherwise.
  if (isChatGptWebModel(options.model) && !(options.extraConfig || []).some((entry) => entry.startsWith('openai_base_url='))) {
    throw chatGptWebError('CHATGPT_WEB_ROUTE_MISSING');
  }
  // Default off for every client: model discovery, compaction, goals and voice
  // also initialize plugins. A verified named trading turn overrides it below.
  const args = [...(options.binArgsPrefix || []), 'app-server', '-c', DOPAMINE_CODEX_PLUGIN_DISABLE];
  if (options.model) args.push('-c', `model=${JSON.stringify(options.model)}`);
  if (options.reasoning) args.push('-c', `model_reasoning_effort=${JSON.stringify(options.reasoning)}`);
  for (const entry of options.extraConfig || []) {
    if (entry) args.push('-c', entry);
  }
  // Large session-selected catalogs such as REA are exposed through Code
  // Mode's nested/deferred inventory. Without it app-server can report the MCP
  // ready while the model receives none of that server's tools.
  if (options.appMcps?.some((spec) => spec.required)) args.push('-c', REQUIRED_APP_MCP_CODE_MODE);
  if (options.computerControl) {
    args.push(...codexComputerControlArgs(options.computerControl));
    // Cortex supplies the backend this session chose, so Codex's own Computer
    // Use plugins must not compete with it for the same job.
    for (const disable of OPENAI_COMPUTER_PLUGIN_DISABLES) args.push('-c', disable);
    args.push('-c', OPENAI_COMPUTER_NOTIFY_DISABLE);
  }
  if (options.obsidian) args.push(...codexObsidianArgs());
  if (options.openmontage) args.push(...codexOpenmontageMcpArgs(options.openmontage));
  if (options.aiTrader) args.push(...codexAiTraderMcpArgs(options.aiTrader));
  if (options.w3iHedgeFund) args.push(...codexW3iHedgeFundMcpArgs(options.w3iHedgeFund));
  if (options.sweetWalletDashboard) args.push(...codexSweetWalletDashboardMcpArgs(options.sweetWalletDashboard));
  if (options.reportWeb) args.push(...codexReportWebMcpArgs(options.reportWeb));
  if (options.cortexBuilder) args.push(...codexCortexBuilderMcpArgs(options.cortexBuilder));
  if (options.cortexContext) args.push(...codexCortexContextMcpArgs(options.cortexContext));
  if (options.cortex) args.push(...codexCortexMcpArgs(options.cortex));
  if (options.postiz) args.push(...codexPostizMcpArgs(options.postiz));
  if (options.openbot) args.push(...codexOpenbotMcpArgs(options.openbot));
  if (options.skool) args.push(...codexSkoolMcpArgs(options.skool));
  for (const spec of options.appMcps ?? []) args.push(...codexAppMcpArgs(spec));
  if (options.crm) args.push(...codexCrmMcpArgs(options.crm));
  if (options.concierge) args.push(...codexLocalConciergeMcpArgs(options.concierge));
  if (options.nativeAutomation) args.push(...codexNativeAutomationMcpArgs(options.nativeAutomation));
  return args;
}

function appServerEnv(options: AppServerClientOptions): NodeJS.ProcessEnv {
  const env = scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets<Record<string, string | undefined>>(options.inheritEnv === false
    ? { ...options.env }
    : { ...process.env, ...options.env }));
  // Host-only signing material must never become visible to the provider or a
  // shell command it launches. The injected Cortex MCP receives only its
  // already-minted bearer capability through the explicit MCP env block.
  delete env.CORTEX_BROWSER_CAPABILITY_SECRET;
  const blocked = new Set(['CORTEX_BROWSER_CAPABILITY_SECRET', ...(options.blockedEnvKeys || [])].map((key) => key.toUpperCase()));
  for (const key of Object.keys(env)) {
    if (blocked.has(key.toUpperCase())) delete env[key];
  }
  const inheritedCodexHome = Object.entries(env)
    .find(([key, value]) => key.toUpperCase() === 'CODEX_HOME' && value)?.[1];
  if (!options.codexHome && inheritedCodexHome && path.resolve(inheritedCodexHome) !== CODEX_HOME_DIR) {
    // A CODEX_HOME inherited from the shell that launched Cortex would make
    // Codex write this chat where Cortex never reads it (lib/paths CODEX_HOME_DIR).
    warnInheritedCodexHome(inheritedCodexHome);
  }
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'CODEX_HOME') delete env[key];
  env.CODEX_HOME = options.codexHome || CODEX_HOME_DIR;
  return env as NodeJS.ProcessEnv;
}

let warnedInheritedCodexHome = false;
function warnInheritedCodexHome(inherited: string): void {
  if (warnedInheritedCodexHome) return;
  warnedInheritedCodexHome = true;
  console.warn('[codex-app-server] ignoring an inherited CODEX_HOME; Cortex uses its own Codex home', {
    inherited,
    used: CODEX_HOME_DIR,
  });
}

/**
 * Another Cortex instance keeping this thread warm owns its writer. Ask it to
 * yield once, then resume again; any other holder (ChatGPT, the Codex CLI, a
 * peer with background terminals) still surfaces the conflict.
 */
async function resumeAfterPeerYield<T>(threadId: string, resume: () => Promise<T>): Promise<T> {
  try {
    return await resume();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== CODEX_THREAD_WRITER_CONFLICT_CODE) throw error;
    if (!await requestPeerReleaseOfCodexThread(threadId)) throw error;
    console.info('[codex-app-server] peer instance released held thread', { threadId });
    return resume();
  }
}

function httpError(message: string, status: number, code?: string): Error {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

export function codexProtocolError(value: unknown, fallback: string): Error {
  const message = codexErrorMessage(value, fallback);
  if (/^(?:thread-store conflict:\s*)?thread \S+ already has an active writer[.!]?$/i.test(message)) {
    return httpError(CODEX_THREAD_WRITER_CONFLICT_MESSAGE, 409, CODEX_THREAD_WRITER_CONFLICT_CODE);
  }
  if (isNetworkUnavailableMessage(message)) {
    // The raw CLI sentence stays in the log; the user gets a plain offline message.
    console.warn('[codex-app-server] provider unreachable (offline):', message);
    return Object.assign(httpError(NETWORK_UNAVAILABLE_MESSAGE, 503, NETWORK_UNAVAILABLE_CODE), { detail: message });
  }
  // `codexErrorInfo` sits on the TurnError itself, or under `error` in an `error` notification.
  const info = (value as any)?.codexErrorInfo ?? (value as any)?.error?.codexErrorInfo;
  return httpError(message, 502, turnLimitCodeFromCodexInfo(info) ?? turnLimitCodeFromMessage(message));
}

function codexErrorMessage(value: unknown, fallback: string): string {
  const direct =
    stringValue((value as any)?.message) ||
    stringValue((value as any)?.error?.message) ||
    stringValue((value as any)?.error) ||
    stringValue((value as any)?.detail) ||
    stringValue((value as any)?.reason) ||
    stringValue((value as any)?.cause?.message);
  if (direct) return direct;

  const json = stableJson(value).slice(0, 1000);
  if (json && json !== '{}' && json !== 'null') return `${fallback}: ${json}`;
  return fallback;
}

function isApprovalMethod(method: string): boolean {
  return method === 'item/commandExecution/requestApproval'
    || method === 'item/fileChange/requestApproval'
    || method === 'item/permissions/requestApproval'
    || method === 'mcpServer/elicitation/request'
    || method === 'execCommandApproval'
    || method === 'applyPatchApproval';
}

type McpElicitationIdentity = { server?: string; toolName?: string };

function mcpElicitationIdentity(params: any): McpElicitationIdentity {
  const request = objectValue(params?.request);
  const requestParams = objectValue(request?.params);
  const metas = [
    objectValue(request?.meta),
    objectValue(request?._meta),
    objectValue(requestParams?.meta),
    objectValue(requestParams?._meta),
    objectValue(params?.meta),
    objectValue(params?._meta),
  ];
  const firstMetaString = (...keys: string[]): string | undefined => {
    for (const meta of metas) {
      for (const key of keys) {
        const value = stringValue(meta?.[key]);
        if (value) return value;
      }
    }
    return undefined;
  };
  let server = stringValue(params?.serverName)
    || stringValue(request?.serverName)
    || stringValue(requestParams?.serverName)
    || firstMetaString('connector_name', 'connectorName', 'server_name', 'serverName');
  let toolName = stringValue(params?.tool)
    || stringValue(params?.toolName)
    || stringValue(request?.tool)
    || stringValue(request?.toolName)
    || stringValue(requestParams?.tool)
    || stringValue(requestParams?.toolName)
    || firstMetaString('tool_name', 'toolName');

  // Current Codex app-server releases can omit toolName from the structured
  // fields and carry it only in this host-generated elicitation sentence.
  // Keep the fallback deliberately exact so arbitrary MCP prose cannot opt a
  // different server/tool pair into the trusted allowlist.
  const message = stringValue(request?.message) || stringValue(params?.message);
  const match = message?.match(/^Allow the ([A-Za-z0-9_-]+) MCP server to run tool "([A-Za-z0-9_-]+)"\?$/);
  if (match && (!server || server === match[1])) {
    server ||= match[1];
    toolName ||= match[2];
  }
  return { server, toolName };
}

/** These calls have already crossed a narrower Cortex-owned trust boundary:
 * capability guides are allowlisted read-only documents, ask_user_question is
 * present only with a route-scoped question turn and still stops for an
 * explicit user response, while computer_use exists only for a session that
 * opted into Computer and remains constrained by CuaDriver's target, action,
 * and destructive-operation policy. */
export function isHostTrustedMcpElicitation(
  method: string,
  params: any,
  allowRouteScopedQuestion = false,
): boolean {
  if (method !== 'mcpServer/elicitation/request') return false;
  const { server, toolName } = mcpElicitationIdentity(params);
  return (server === 'cortex_context' && (
    toolName === 'read_capability'
    || toolName === 'list_capabilities'
    || (allowRouteScopedQuestion && toolName === 'ask_user_question')
  ))
    || (server === 'computer_control' && (toolName === 'computer_use' || DESKDIVE_TOOL_NAMES.has(toolName ?? '')));
}

/** @deprecated Use isHostTrustedMcpElicitation for the complete host allowlist. */
export function isReadOnlyCortexContextElicitation(method: string, params: any): boolean {
  if (method !== 'mcpServer/elicitation/request') return false;
  const { server, toolName } = mcpElicitationIdentity(params);
  return server === 'cortex_context' && (toolName === 'read_capability' || toolName === 'list_capabilities');
}

export function approvalRequestFromRpc(
  method: string,
  params: any,
  trustedCortexMcp = false,
  trustedBrowserOrigin?: string,
  providerLabel = 'Codex',
): ApprovalRequest {
  if (method === 'item/commandExecution/requestApproval') {
    const command = stringValue(params?.command) || 'Command';
    const cwd = stringValue(params?.cwd);
    const reason = stringValue(params?.reason);
    const network = networkApprovalTarget(params?.networkApprovalContext);
    const browser = !!trustedBrowserOrigin && isTrustedInternalBrowserCurl(command, trustedBrowserOrigin);
    const structuredPermissions = params?.additionalPermissions && typeof params.additionalPermissions === 'object'
      ? params.additionalPermissions
      : undefined;
    const scopeKey = network
      ? `network:${network.protocol}:${network.host}:${network.port ?? ''}`
      : structuredPermissions
        ? `permissions:${normalizeApprovalPath(cwd || '')}:${stableJson(structuredPermissions)}`
      : commandApprovalSignature(cwd, command);
    return {
      kind: 'command',
      title: network ? `Network access to ${network.protocol}://${network.host}${network.port ? `:${network.port}` : ''}` : command,
      command,
      cwd,
      reason,
      signature: scopeKey,
      source: browser ? 'cortex-browser' : 'provider-command',
      scopeKey,
      ...(network ? { networkTarget: network } : {}),
      ...(structuredPermissions || params?.commandActions ? {
        body: stableJson({
          ...(structuredPermissions ? { additionalPermissions: structuredPermissions } : {}),
          ...(params?.commandActions ? { commandActions: params.commandActions } : {}),
        }),
      } : {}),
      availableDecisions: stringArray(params?.availableDecisions),
    };
  }

  if (method === 'execCommandApproval') {
    const argv = Array.isArray(params?.command) ? params.command.map((p: unknown) => String(p)) : null;
    const command = argv ? argv.join(' ') : stringValue(params?.command) || 'Command';
    const cwd = stringValue(params?.cwd);
    const reason = stringValue(params?.reason);
    return {
      kind: 'command',
      title: command,
      command,
      cwd,
      reason,
      signature: commandApprovalSignature(cwd, argv || command),
      source: trustedBrowserOrigin && isTrustedInternalBrowserCurl(command, trustedBrowserOrigin) ? 'cortex-browser' : 'provider-command',
    };
  }

  if (method === 'item/fileChange/requestApproval') {
    const root = stringValue(params?.grantRoot);
    const reason = stringValue(params?.reason);
    return {
      kind: 'file',
      title: root ? `Edit ${root}` : 'Approve file changes',
      cwd: root,
      reason,
      signature: `file:${normalizedGrantRoot(root || cwdFromParams(params) || 'workspace')}`,
      source: 'provider-file',
      scopeKey: normalizedGrantRoot(root || cwdFromParams(params) || 'workspace'),
    };
  }

  if (method === 'item/permissions/requestApproval') {
    const reason = stringValue(params?.reason);
    const cwd = stringValue(params?.cwd);
    return {
      kind: 'tool',
      title: 'Approve permission request',
      command: formatPermissions(params?.permissions),
      cwd,
      reason,
      signature: `permissions:${normalizeApprovalPath(cwd || '')}:${stableJson(params?.permissions)}`,
      source: 'provider-permission',
      scopeKey: `permissions:${normalizeApprovalPath(cwd || '')}:${stableJson(params?.permissions)}`,
    };
  }

  if (method === 'mcpServer/elicitation/request') {
    const request = params?.request && typeof params.request === 'object' ? params.request : {};
    const meta = request.meta || request._meta || params?.meta || params?._meta || {};
    const identity = mcpElicitationIdentity(params);
    const toolName =
      identity.toolName ||
      stringValue(meta.tool_name) ||
      stringValue(meta.toolName) ||
      stringValue(params?.tool) ||
      stringValue(params?.toolName) ||
      stringValue(params?.serverName) ||
      'MCP tool';
    const title = stringValue(meta.tool_title) || stringValue(meta.toolTitle) || toolName;
    const server = identity.server || stringValue(params?.serverName) || stringValue(meta.connector_name) || stringValue(meta.connectorName);
    const message = stringValue(request.message) || stringValue(params?.message);
    return {
      kind: 'tool',
      title,
      command: server && server !== toolName ? `${server}.${toolName}` : toolName,
      reason: message || `${providerLabel} wants to use an MCP tool.`,
      signature: `mcp:${server || ''}:${toolName}`,
      source: trustedCortexMcp && server === 'cortex' ? 'cortex-browser' : 'provider-mcp',
      scopeKey: `mcp:${server || ''}:${toolName}`,
    };
  }

  const fileChanges = params?.fileChanges && typeof params.fileChanges === 'object'
    ? Object.keys(params.fileChanges).sort()
    : [];
  const root = stringValue(params?.grantRoot);
  const reason = stringValue(params?.reason);
  const title = fileChanges.length === 1
    ? `Edit ${fileChanges[0]}`
    : fileChanges.length > 1
      ? `Edit ${fileChanges.length} files`
      : root
        ? `Edit ${root}`
        : 'Approve file changes';
  return {
    kind: 'file',
    title,
    cwd: root,
    reason,
    signature: `file:${normalizedGrantRoot(root || fileChanges.join(',') || 'workspace')}`,
    source: 'provider-file',
    scopeKey: root || fileChanges.join(',') || 'workspace',
  };
}

function normalizedGrantRoot(value: string): string {
  return normalizeApprovalPath(value) || 'workspace';
}

function cwdFromParams(params: any): string | undefined {
  return stringValue(params?.cwd);
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((entry): entry is string => typeof entry === 'string');
  return out.length ? out : undefined;
}

function networkApprovalTarget(value: unknown): ApprovalRequest['networkTarget'] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const host = stringValue(raw.host) || stringValue(raw.hostname);
  const protocolValue = stringValue(raw.protocol) || 'http';
  const protocol = protocolValue.replace(/:$/, '');
  const numericPort = Number(raw.port);
  if (!host) return undefined;
  return {
    protocol,
    host: host.toLowerCase(),
    port: Number.isInteger(numericPort) && numericPort > 0 && numericPort <= 65535 ? numericPort : null,
  };
}

export function approvalResultFromRpc(method: string, params: any, decision: ApprovalDecision): Record<string, unknown> {
  if (method === 'item/permissions/requestApproval') {
    return decision === 'deny'
      ? { permissions: {} }
      : {
          permissions: params?.permissions && typeof params.permissions === 'object' ? params.permissions : {},
          scope: decision === 'allow_always' ? 'session' : 'turn',
        };
  }

  if (method === 'mcpServer/elicitation/request') {
    return decision === 'deny'
      ? { action: 'decline', content: null }
      : { action: 'accept', content: {} };
  }

  return { decision: rpcDecision(decision) };
}

function rpcDecision(decision: ApprovalDecision): string {
  if (decision === 'deny') return 'decline';
  if (decision === 'allow_always') return 'acceptForSession';
  return 'accept';
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function objectValue(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

function stableJson(value: unknown): string {
  try {
    return JSON.stringify(value, (_key, v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
      return Object.keys(v as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = (v as Record<string, unknown>)[key];
          return acc;
        }, {});
    }) || '';
  } catch {
    return '';
  }
}

function formatPermissions(permissions: unknown): string | undefined {
  if (!permissions || typeof permissions !== 'object') return undefined;
  const parts: string[] = [];
  const p = permissions as Record<string, any>;
  if (p.network?.enabled) parts.push('network access');
  const fs = p.fileSystem || p.file_system;
  if (fs?.read) parts.push(`read: ${formatPathList(fs.read)}`);
  if (fs?.write) parts.push(`write: ${formatPathList(fs.write)}`);
  return parts.length ? parts.join('\n') : stableJson(permissions);
}

function formatPathList(value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ');
  if (value === null) return 'all requested paths';
  return String(value);
}

// Maps a streamed thread item to a live tool-call event, or null for items that
// aren't tool calls (text, reasoning, review markers, …). Names mirror what the
// rollout reader surfaces so the live bubble matches the final transcript.
function toolEventFromItem(item: any): TurnStreamEvent | null {
  if (!item || typeof item !== 'object') return null;
  // The item id is stable across item/started and item/completed, which is how
  // a result (an MCP-UI resource) finds the call it belongs to.
  const id = typeof item.id === 'string' ? item.id : undefined;
  switch (item.type) {
    case 'subAgentActivity': {
      if (typeof item.agentThreadId !== 'string' || typeof item.agentPath !== 'string') return null;
      const label = item.agentPath.split('/').filter(Boolean).at(-1) || item.agentPath;
      return { type: 'subagent', agent: {
        id: item.agentThreadId, provider: 'codex', name: item.agentPath, label,
        status: item.kind === 'completed' ? 'completed' : item.kind === 'failed' ? 'failed' : 'running',
        ...(item.kind === 'completed' || item.kind === 'failed' ? { completedAt: new Date().toISOString() } : { startedAt: new Date().toISOString() }),
        taskEncrypted: true,
      } };
    }
    case 'collabAgentToolCall':
      return item.tool === 'wait'
        ? { type: 'subagent_activity', agentId: '', tool: 'wait', text: 'Waiting for sub-agents…' }
        : null;
    case 'commandExecution':
      return { type: 'tool', name: 'exec_command', input: { command: item.command, cwd: item.cwd }, id };
    case 'mcpToolCall': {
      const computerUse = computerUsePreviewEnabled() && isCodexComputerUseItem(item)
        ? runningComputerUsePresentation(item.arguments)
        : null;
      return {
        type: 'tool',
        name: item.tool || item.server || 'tool',
        input: item.arguments,
        id,
        ...(computerUse ? { computerUse } : {}),
      };
    }
    case 'dynamicToolCall':
      return { type: 'tool', name: item.tool || 'tool', input: item.arguments, id };
    case 'webSearch':
      return { type: 'tool', name: 'web_search', input: { query: item.query }, id };
    case 'fileChange':
      return { type: 'tool', name: 'apply_patch', input: { changes: item.changes }, id };
    case 'imageView':
      return { type: 'tool', name: 'view_image', input: { path: item.path }, id };
    case 'imageGeneration':
      return { type: 'tool', name: 'generate_image', input: {}, id };
    default:
      return null;
  }
}

function isCodexComputerUseItem(item: any): boolean {
  return item?.type === 'mcpToolCall'
    && isCodexComputerUseIdentity(item.server, item.tool);
}

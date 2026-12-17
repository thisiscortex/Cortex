import { debugEnvNames, startDebugTrace, type DebugTraceHandle } from '@/lib/session-debug/store';
import { claudeTurnInputs } from './claude-turn-guidance';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, execFile, execFileSync } from 'child_process';
import {
  cwdToSlug,
  cwdForClaudeProject,
  findSlugForSession,
  invalidateProjectsCache,
  listProjects,
  readCliSession,
  resolveSessionPath,
  slugToCwd,
} from '@/lib/sessions';
import { AI_TRADER_PRODUCT_ID, OPENBOT_PRODUCT_ID, OPENMONTAGE_PRODUCT_ID, POSTIZ_PRODUCT_ID, REPORT_WEB_PRODUCT_ID, SKOOL_PRODUCT_ID, W3I_HEDGE_FUND_PRODUCT_ID } from '@/lib/appstore';
import { aiTraderMcpSpawnSpec } from '@/lib/ai-trader-mcp';
import { claudeTradingSkillSettings, tradingSkillEnvironment } from '@/lib/trading-skill-activation';
import { w3iHedgeFundMcpSpawnSpec } from '@/lib/w3i-hedge-fund-mcp';
import { sweetWalletDashboardMcpSpawnSpec } from '@/lib/sweet-wallet-dashboard-mcp';
import { reportWebMcpSpawnSpec } from '@/lib/report-web-mcp';
import { crmMcpSpawnSpec } from '@/lib/comp-crm/mcp';
import { localConciergeMcpSpawnSpec, scrubLocalConciergeProviderEnvironment } from '@/lib/local-concierge/mcp';
import { cortexBuilderMcpSpawnSpec } from '@/lib/cortex-builder-mcp';
import { cortexContextMcpSpawnSpec } from '@/lib/cortex-context-mcp';
import { cortexMcpSpawnSpec } from '@/lib/cortex-mcp';
import { CLAUDE_API_KEY_INVALID_CODE, CLAUDE_CLI_LOGIN_REQUIRED_CODE, ensureClaudeCliLoggedIn, type ClaudeCliLaunchOptions } from '@/lib/claude-cli-auth';
import { findClaudeSessionOwner } from '@/lib/claude-remote-control/session-owner';
import { computerControlSpawnSpec } from '@/lib/computer-control';
import { obsidianSkillsSpec, withObsidianGuidance } from '@/lib/obsidian-skills';
import { openmontageMcpSpawnSpec } from '@/lib/openmontage-mcp';
import { nativeAutomationMcpSpawnSpec } from '@/lib/native-automation-mcp';
import { scrubMetaApiSecrets } from '@/lib/meta-model-api/config';
import { postizMcpSpawnSpec } from '@/lib/postiz-mcp';
import { openbotMcpSpawnSpec } from '@/lib/openbot-mcp';
import { uiRefFromToolResult } from '@/lib/mcp-ui';
import {
  isClaudeComputerUseTool,
  runningComputerUsePresentation,
  type ComputerUsePresentation,
} from '@/lib/computer-use-presentation';
import { computerUsePreviewEnabled, materializeComputerUseResult } from '@/lib/computer-use-result';
import { skoolMcpSpawnSpec } from '@/lib/skool-mcp';
import { installedAppMcpSpecs } from '@/lib/appstore/engine/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, CORTEX_DATA_DIR, findClaudeBin, findNodeBin, SCRIPTS_DIR } from '@/lib/paths';
import { loadSettings } from '@/lib/settings';
import { beginPromptSuggestion, cleanPromptSuggestion, settlePromptSuggestion } from '@/lib/prompt-suggestions';
import { promptSuggestionsEnabled } from '@/lib/prompt-suggestions-settings';
import { interruptErrorFromSignal } from '@/lib/interrupt-registry';
import { normalizeTurnModel } from '@/lib/turn-model';
import { targetForWorkspace } from '@/lib/builder/targets';
import type { Conversation, Project } from '@/lib/types';
import type { CompactContextInput, Engine, RunTurnInput, RunTurnResult } from './types';
import { ensureClaudeLoginFresh } from '@/lib/claude-login-refresh';
import { publishLiveQuotaObservation } from '@/lib/usage/live-quota-ingest';
import { parseClaudeRateLimitInfo } from '@/lib/usage/quota-windows';
import { startClaudeTurnMetrics } from './claude-turn-metrics';
import {
  claudeHeldSessionsEnabled,
  ClaudeProcessGoneError,
  discardHeldClaudeSessionSync,
  releaseHeldClaudeSession,
  ClaudeTurnProcess,
  holdClaudeProcess,
  takeHeldClaudeProcess,
  type ClaudeProcessSpawn,
} from './claude-held-sessions';
import { turnLimitCodeFromMessage } from '../turn-limit/turn-limit';
import {
  bindClaudeSessionLease,
  claudeSessionLeaseHandle,
  clearClaudeLeaseTurn,
  codexAppApprovalReference,
  recordClaudeLeaseTurn,
} from '@/lib/codex-session-leases';
import { activeProviderApiKey, withClaudeProviderAuthSettings } from '@/lib/provider-auth';

/**
 * A session followed its relocated project into another slug folder; an open
 * view still holding the old slug keeps reading the same transcript.
 */
function claudeSessionPath(slug: string, sessionId: string): string | null {
  const filePath = resolveSessionPath(slug, sessionId);
  if (!filePath || fs.existsSync(filePath)) return filePath;
  const moved = findSlugForSession(sessionId);
  return moved && moved !== slug ? resolveSessionPath(moved, sessionId) : filePath;
}

/** Delete one Claude transcript and its provider-owned per-session tool-result
 * directory without touching project memory or sibling sessions. A replaced
 * sidecar symlink is unlinked as a leaf and is never followed. */
export function deleteClaudeSessionArtifacts(filePath: string, sessionId: string): void {
  const projectDir = path.dirname(filePath);
  if (path.basename(filePath) !== `${sessionId}.jsonl` || !path.isAbsolute(filePath)) {
    throw new Error('Invalid Claude session artifact path.');
  }
  const sidecar = path.join(projectDir, sessionId);
  if (path.dirname(sidecar) !== projectDir) throw new Error('Invalid Claude session sidecar path.');
  try {
    const stat = fs.lstatSync(sidecar);
    if (stat.isSymbolicLink()) fs.unlinkSync(sidecar);
    else if (stat.isDirectory()) {
      const projectReal = fs.realpathSync.native(projectDir);
      const sidecarReal = fs.realpathSync.native(sidecar);
      if (!sidecarReal.startsWith(`${projectReal}${path.sep}`)) {
        throw new Error('Claude session sidecar escaped its project directory.');
      }
      fs.rmSync(sidecar, { recursive: true, force: false });
    } else {
      throw new Error('Claude session sidecar is not a directory.');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
  try { fs.unlinkSync(filePath); } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
}

export const claudeEngine: Engine = {
  kind: 'claude',
  listProjects,
  getProjectDirectory: cwdForClaudeProject,
  readSession(slug: string, sessionId: string): Conversation {
    const filePath = claudeSessionPath(slug, sessionId);
    if (!filePath || !fs.existsSync(filePath)) {
      throw Object.assign(new Error('Not found'), { status: 404 });
    }
    return readCliSession(filePath);
  },
  runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    return runClaudeTurn(input);
  },
  compactContext(input: CompactContextInput) {
    const cwd = slugToCwd(input.slug);
    if (!cwd) throw Object.assign(new Error('Claude project working directory was not found.'), { status: 404 });
    return compactClaudeTurn({
      cwd,
      sessionId: input.sessionId,
      focus: input.focus,
      signal: input.signal,
    }).then(() => ({ sessionId: input.sessionId }));
  },
  getSessionFilePath(slug: string, sessionId: string): string | null {
    return claudeSessionPath(slug, sessionId);
  },
  getSessionArtifactPaths(slug: string, sessionId: string): string[] {
    const filePath = claudeSessionPath(slug, sessionId);
    if (!filePath) return [];
    const sidecar = path.join(path.dirname(filePath), sessionId);
    const artifacts = fs.existsSync(sidecar) ? [filePath, sidecar] : [filePath];
    const rewindDir = path.join(CORTEX_DATA_DIR, 'session-rewinds');
    try {
      for (const name of fs.readdirSync(rewindDir)) {
        if (name.startsWith(`claude-${path.basename(sessionId)}-`) && name.endsWith('.jsonl')) artifacts.push(path.join(rewindDir, name));
      }
    } catch { /* No rewind backups for this session. */ }
    return artifacts;
  },
  assertSessionLockable(_slug: string, sessionId: string): void {
    const owner = findClaudeSessionOwner(sessionId);
    if (!owner) return;
    const label = owner.entrypoint === 'claude-desktop' ? 'Claude Desktop' : 'another Claude process';
    throw Object.assign(new Error(`Close this conversation in ${label} before locking it.`), { status: 409, code: 'chat_lock_external_writer' });
  },
  deleteSession(slug: string, sessionId: string): void {
    discardHeldClaudeSessionSync(sessionId);
    const filePath = claudeSessionPath(slug, sessionId);
    if (filePath) deleteClaudeSessionArtifacts(filePath, sessionId);
    invalidateProjectsCache();
  },
};

const systemPromptSnapshotSupport = new Map<string, boolean>();

/** A held CLI sends its prompt suggestion shortly after `result`; give up after this. */
const HELD_SUGGESTION_WAIT_MS = 15_000;

function claudeSupportsSystemPromptSnapshotOff(options: ClaudeCliLaunchOptions): boolean {
  if (options.systemPromptSnapshotSupport !== undefined) return options.systemPromptSnapshotSupport;
  const binPath = options.binPath || findClaudeBin();
  let key = binPath;
  try {
    const stat = fs.statSync(binPath);
    // A managed update replaces or rewrites the executable, so identity and
    // timestamps naturally invalidate the capability result without global
    // configuration or an updater callback.
    key = `${binPath}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  } catch {
    return false;
  }
  const cached = systemPromptSnapshotSupport.get(key);
  if (cached !== undefined) return cached;
  let supported = false;
  try {
    const help = execFileSync(binPath, [...(options.binArgsPrefix || []), '--help'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10_000,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
    });
    supported = /--system-prompt-snapshot\b/.test(help);
  } catch {
    // An override/wrapper that cannot expose help must retain the known legacy
    // append behavior rather than fail a user turn on a capability probe.
  }
  systemPromptSnapshotSupport.clear();
  systemPromptSnapshotSupport.set(key, supported);
  return supported;
}

export function claudeTurnBrowserArgs(
  access: RunTurnInput['providerBrowserAccess'],
): string[] {
  return access === 'disabled'
    ? ['--disallowedTools', 'WebSearch,WebFetch,mcp__claude-in-chrome__*']
    : [];
}

function canonicalDirectory(directory: string): string {
  const resolved = path.resolve(directory);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

/** Builder downloads an allowlisted source, but its provider-owned
 * `.claude/settings.json` may itself grant tools. Until the user has explicitly
 * trusted that checkout in Claude Code, omit project/local setting sources
 * instead of mutating ~/.claude.json or failing the whole non-interactive turn. */
export function claudeBuilderWorkspaceSettingArgs(
  cwd: string,
  claudeConfigFile = path.join(os.homedir(), '.claude.json'),
): string[] {
  if (targetForWorkspace(cwd) === null) return [];

  const candidates = new Set([cwd, path.resolve(cwd), canonicalDirectory(cwd)]);
  try {
    const config = JSON.parse(fs.readFileSync(claudeConfigFile, 'utf8')) as {
      projects?: Record<string, { hasTrustDialogAccepted?: unknown }>;
    };
    for (const candidate of candidates) {
      if (config.projects?.[candidate]?.hasTrustDialogAccepted === true) return [];
    }
  } catch {
    // Missing/malformed provider state is untrusted, never implicit consent.
  }

  return ['--setting-sources', 'user'];
}

export async function runClaudeTurn({
  sessionId,
  slug,
  prompt,
  systemPrompt,
  turnGuidance,
  turnReference,
  cwd: inputCwd,
  model,
  reasoning,
  fastMode,
  onDelta,
  onEvent,
  onApproval,
  permissionMode,
  approvalTurnId,
  approvalBaseUrl,
  computerControl,
  computerControlCuaMutation,
  sessionIdentity,
  obsidian,
  appMcps,
  crm,
  concierge,
  cortexBuilder,
  cortexContext,
  providerBrowserAccess,
  control,
  signal,
  holdProcess,
}: RunTurnInput, cliOptions: ClaudeCliLaunchOptions = {}): Promise<RunTurnResult> {
  const cwd = inputCwd || (slug ? slugToCwd(slug) : null);
  if (!cwd) {
    throw Object.assign(
      new Error(slug ? `Cannot resolve working directory for project: ${slug}` : 'Working directory is required'),
      { status: 400 },
    );
  }
  ensureClaudeCliLoggedIn(cliOptions);
  // A turn can be stopped at any moment; it must not be the CLI that renews an
  // expiring login (see lib/claude-login-refresh.ts). Verifier binaries skip it.
  if (!cliOptions.binPath) await ensureClaudeLoginFresh();

  // `stream-json` (with `--verbose --include-partial-messages`) emits realtime
  // JSONL: per-token `text_delta` events while the model writes, then a final
  // `result` event carrying the complete text and session id. We surface the
  // deltas through `onDelta` and still accumulate the full reply for the return.
  const interactive = !!onApproval && permissionMode !== 'full';
  if (interactive && (!approvalTurnId || !approvalBaseUrl)) {
    throw Object.assign(new Error('Claude approval hook is missing turn routing metadata'), { status: 500 });
  }

  // One lease per session instead of per-turn credentials in the spawn inputs, so
  // a session's spawn inputs stay the same from turn to turn. The route still mints
  // and revokes the credentials per turn; MCP children fetch them per call.
  const lease = approvalTurnId ? claudeSessionLeaseHandle(sessionId) : null;
  const approvalReference = lease ? codexAppApprovalReference(lease) : approvalTurnId;
  // Only a leased turn's spawn inputs can serve a later turn.
  const holdSession = holdProcess === true && !!lease && claudeHeldSessionsEnabled();

  const streamArgs = [
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
  ];
  // Predicted next message (lib/prompt-suggestions.ts). The env var turns the
  // feature on in print mode and skips the CLI's unused-suggestion back-off,
  // which Cortex cannot reset because it never shows the CLI's own UI.
  // Verifier binaries (binPath) do not know the flag.
  const promptSuggestions = !cliOptions.binPath && promptSuggestionsEnabled();
  if (promptSuggestions) streamArgs.push('--prompt-suggestions');
  const modelArgs = [
    ...(model ? ['--model', model] : []),
    ...(reasoning ? ['--effort', reasoning] : []),
  ];
  const computerControlSpec = computerControl
    ? computerControlSpawnSpec(sessionId || approvalTurnId || 'new-session', sessionIdentity, { enableCuaMutation: computerControlCuaMutation })
    : null;
  const obsidianSpec = obsidian ? obsidianSkillsSpec() : null;
  const crmSpec = crmMcpSpawnSpec(crm, lease?.scoped.crm);
  const conciergeSpec = localConciergeMcpSpawnSpec(concierge, lease?.scoped.concierge);
  // Unlike computer-control (opt-in per turn), OpenMontage is
  // registered on every turn once the add-on is installed — it's meant to be
  // usable from any session, not just ones already rooted in its checkout.
  const openmontageSpec = loadSettings().installedProducts[OPENMONTAGE_PRODUCT_ID] === true
    ? openmontageMcpSpawnSpec()
    : null;
  const aiTraderSpec = loadSettings().installedProducts[AI_TRADER_PRODUCT_ID] === true
    ? aiTraderMcpSpawnSpec(prompt)
    : null;
  const installedProducts = loadSettings().installedProducts;
  const w3iHedgeFundSpec = installedProducts[W3I_HEDGE_FUND_PRODUCT_ID] === true
    ? w3iHedgeFundMcpSpawnSpec()
    : null;
  const sweetWalletDashboardSpec = sweetWalletDashboardMcpSpawnSpec();
  const reportWebSpec = installedProducts[REPORT_WEB_PRODUCT_ID] === true
    ? reportWebMcpSpawnSpec()
    : null;
  const cortexBuilderSpec = cortexBuilder ? cortexBuilderMcpSpawnSpec() : null;
  const cortexContextSpec = cortexContext
    ? cortexContextMcpSpawnSpec(lease ? { ...cortexContext, questionLease: lease.token } : cortexContext)
    : null;
  const cortexSpec = cortexContext
    ? cortexMcpSpawnSpec(lease ? { ...cortexContext, codexLease: lease.scoped.cortex } : cortexContext)
    : null;
  // Like OpenMontage, registered on every turn once installed (and an API key is
  // saved) so Postiz scheduling is usable from any session.
  const postizSpec = loadSettings().installedProducts[POSTIZ_PRODUCT_ID] === true
    ? postizMcpSpawnSpec()
    : null;
  // Registered on every turn once installed, same as Postiz, so any session can
  // drive a bot. Every tool it exposes goes back through Cortex's own gateway,
  // where the policy is evaluated and the audit row is written.
  const openbotSpec = loadSettings().installedProducts[OPENBOT_PRODUCT_ID] === true
    ? openbotMcpSpawnSpec()
    : null;
  const skoolSpec = cortexContext && loadSettings().installedProducts[SKOOL_PRODUCT_ID] === true
    ? skoolMcpSpawnSpec(cortexContext)
    : null;
  // Also always-on once installed, so the code graph is queryable from any
  // session rather than only ones rooted in an indexed checkout.
  const appMcpSpecs = installedAppMcpSpecs({ provider: 'claude', enabledAppIds: appMcps, permissionMode, chromeDevToolsTarget: cortexContext?.chromeDevToolsTarget, chromeDevToolsLeaseSeed: lease?.token, sessionIdentity, origin: cortexContext?.origin, approvalTurnId: approvalReference, bindingIssuedAt: lease?.createdAt });
  // Claude receives Cortex-native scheduling through MCP rather than Codex's
  // app-server-only dynamic-tools protocol. The adapter is scoped to this
  // provider/project/session and can only mutate scheduler records.
  const nativeAutomationSpec = nativeAutomationMcpSpawnSpec({
    provider: 'claude',
    cwd,
    slug: slug || cwdToSlug(cwd),
    sessionId,
    model,
    reasoning,
  });
  // `--mcp-config` is a single variadic flag, so every opt-in server must be
  // merged into one JSON config instead of repeating the flag.
  const mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> = {
    ...(computerControlSpec
      ? { computer_control: { command: computerControlSpec.nodeBin, args: [computerControlSpec.serverPath], env: computerControlSpec.env } }
      : {}),
    ...(crmSpec
      ? { crm: { command: crmSpec.nodeBin, args: [crmSpec.serverPath], env: crmSpec.env } }
      : {}),
    ...(conciergeSpec
      ? { local_concierge: { command: conciergeSpec.nodeBin, args: [conciergeSpec.serverPath], env: conciergeSpec.env } }
      : {}),
    ...(openmontageSpec
      ? { openmontage: { command: openmontageSpec.nodeBin, args: [openmontageSpec.serverPath], env: openmontageSpec.env } }
      : {}),
    ...(aiTraderSpec
      ? { ai_trader: { command: aiTraderSpec.nodeBin, args: [aiTraderSpec.serverPath], env: aiTraderSpec.env } }
      : {}),
    ...(w3iHedgeFundSpec
      ? { w3i_hedge_fund: { command: w3iHedgeFundSpec.nodeBin, args: [w3iHedgeFundSpec.serverPath], env: w3iHedgeFundSpec.env } }
      : {}),
    ...(sweetWalletDashboardSpec
      ? { sweet_wallet_dashboard: { command: sweetWalletDashboardSpec.nodeBin, args: [sweetWalletDashboardSpec.serverPath], env: sweetWalletDashboardSpec.env } }
      : {}),
    ...(reportWebSpec
      ? { web3_accountant: { command: reportWebSpec.nodeBin, args: [reportWebSpec.serverPath], env: reportWebSpec.env } }
      : {}),
    ...(cortexBuilderSpec
      ? { cortex_builder: { command: cortexBuilderSpec.nodeBin, args: [cortexBuilderSpec.serverPath], env: cortexBuilderSpec.env } }
      : {}),
    ...(cortexContextSpec
      ? { cortex_context: { command: cortexContextSpec.nodeBin, args: [cortexContextSpec.serverPath], env: cortexContextSpec.env } }
      : {}),
    ...(cortexSpec
      ? { cortex: { command: cortexSpec.nodeBin, args: cortexSpec.args, env: cortexSpec.env } }
      : {}),
    ...(postizSpec
      ? { postiz: { command: postizSpec.nodeBin, args: [postizSpec.serverPath], env: postizSpec.env } }
      : {}),
    ...(openbotSpec
      ? { openbot: { command: openbotSpec.nodeBin, args: [openbotSpec.serverPath], env: openbotSpec.env } }
      : {}),
    ...(skoolSpec
      ? { skool: { command: skoolSpec.nodeBin, args: [skoolSpec.serverPath], env: skoolSpec.env } }
      : {}),
    ...Object.fromEntries(appMcpSpecs.map((spec) => [
      spec.name,
      { command: spec.nodeBin, args: [spec.serverPath], env: spec.env },
    ])),
    ...(nativeAutomationSpec
      ? { cortex_automations: { command: nativeAutomationSpec.nodeBin, args: [nativeAutomationSpec.serverPath], env: nativeAutomationSpec.env } }
      : {}),
  };
  const turnInputs = claudeTurnInputs({ prompt, systemPrompt, turnGuidance, turnReference });
  const turnSystemPrompt = withObsidianGuidance(turnInputs.systemPrompt, obsidianSpec);
  const mcpArgs = Object.keys(mcpServers).length
    ? ['--mcp-config', JSON.stringify({ mcpServers })]
    : [];
  if (interactive) {
    streamArgs.push('--include-hook-events', '--add-dir', cwd);
    if (permissionMode === 'plan') streamArgs.push('--permission-mode', 'plan');
  } else {
    // Non-interactive callers and explicit UI skip-permissions turns have no
    // approval gate, so preserve the historical full-access behavior.
    streamArgs.push('--dangerously-skip-permissions');
  }
  const turnSettings = interactive ? JSON.parse(claudeApprovalSettings(approvalReference!, approvalBaseUrl!, permissionMode || 'default')) : {};
  // Only host-derived Claude config overrides the provider default. Headless
  // callers omit it and keep their historical settings behavior.
  if (fastMode?.provider === 'claude') turnSettings.fastMode = fastMode.enabled;
  streamArgs.push('--settings', withClaudeProviderAuthSettings(
    claudeTradingSkillSettings(prompt, JSON.stringify(turnSettings)),
  ));
  // `-p` is print mode. The prompt goes through stdin, not argv: it carries
  // hidden runtime memory (browser memory, recalled memory, and a cross-provider
  // fork archive of up to ~128 KB), and Windows caps a whole command line at
  // 32,767 chars, so a positional prompt fails to spawn with ENAMETOOLONG. Stdin
  // also keeps memory that starts with `---` from being parsed as a CLI flag.
  const args = [
    '-p',
    ...(sessionId ? ['--resume', sessionId] : []),
    ...modelArgs,
    ...streamArgs,
    ...claudeBuilderWorkspaceSettingArgs(cwd),
    ...claudeTurnBrowserArgs(providerBrowserAccess),
    ...mcpArgs,
    // Obsidian skills load for this session only; nothing is installed globally.
    ...(obsidianSpec ? ['--plugin-dir', obsidianSpec.pluginDir] : []),
    // Claude CLI snapshots system guidance on a conversation's first request
    // by default. Cortex guidance is deliberately current-state context (for
    // example a response-style Normal/uninstall transition), so resumes must
    // render the supplied guidance again instead of replaying that snapshot.
    ...(turnSystemPrompt
      ? [
          ...(claudeSupportsSystemPromptSnapshotOff(cliOptions) ? ['--system-prompt-snapshot', 'off'] : []),
          '--append-system-prompt', turnSystemPrompt,
        ]
      : []),
  ];

  let accumulated = '';
  let nextSessionId = sessionId;
  let finalReply: string | undefined;
  let observedModel: string | undefined;
  const toolBlocks = new Map<number, { name: string; input: unknown; json: string; id: string }>();
  const computerUseCalls = new Map<string, ComputerUsePresentation>();
  const toolNamesById = new Map<string, string>();
  const toolsInFlight = new Set<string>();
  const reportToolsInFlight = () => control?.onToolsInFlight?.(toolsInFlight.size);
  let mcpTransportUnhealthy = false;
  const childActivitySeen = new Set<string>();
  const thinkingBlocks = new Set<number>();
  let thinkingMessageIndex = 0;
  let resumableSessionId: string | undefined;
  let resumabilityTimer: NodeJS.Timeout | undefined;

  const probeResumability = () => {
    if (!nextSessionId || resumableSessionId === nextSessionId) return;
    const sessionSlug = findSlugForSession(nextSessionId) || slug || cwdToSlug(cwd);
    const sessionPath = resolveSessionPath(sessionSlug, nextSessionId);
    try {
      if (!sessionPath || fs.statSync(sessionPath).size === 0) return;
      resumableSessionId = nextSessionId;
      control?.onSessionResumable?.(nextSessionId);
      if (resumabilityTimer) {
        clearInterval(resumabilityTimer);
        resumabilityTimer = undefined;
      }
    } catch {
      // The init event can arrive just before Claude flushes the transcript.
    }
  };
  const announceSession = (nextId: string) => {
    nextSessionId = nextId;
    debugTrace.setSession(nextId);
    if (lease) bindClaudeSessionLease(lease.token, nextId);
    control?.onSessionIdentified?.(nextId);
    probeResumability();
    if (resumableSessionId !== nextId && !resumabilityTimer) {
      resumabilityTimer = setInterval(probeResumability, 50);
      resumabilityTimer.unref?.();
    }
  };

  if (sessionId) {
    resumableSessionId = sessionId;
    control?.onSessionIdentified?.(sessionId);
    control?.onSessionResumable?.(sessionId);
  }

  const settingsJson = args[args.indexOf('--settings') + 1];
  const excludedFromOtherArgs = new Set<string | undefined>(['--resume', sessionId, ...modelArgs, ...mcpArgs, turnSystemPrompt, settingsJson]);
  const metrics = startClaudeTurnMetrics({
    resumed: !!sessionId,
    transcriptBytes: claudeTranscriptBytes(sessionId, slug, cwd),
    spawnInputs: {
      command: claudeCommandIdentity(cliOptions.binPath || findClaudeBin()),
      cwd,
      model,
      reasoning,
      permissionMode,
      settings: JSON.parse(settingsJson),
      systemPrompt: turnSystemPrompt,
      // The cortex handoff path is random and consumed at spawn; `identity` digests what the child runs with.
      mcpServers: { ...mcpServers, ...(cortexSpec ? { cortex: { identity: cortexSpec.identity } } : {}) },
      env: tradingSkillEnvironment(prompt),
      otherArgs: args.filter((arg) => !excludedFromOtherArgs.has(arg)),
    },
  });
  let metricsOutcome: 'completed' | 'failed' = 'failed';
  if (lease && approvalTurnId) {
    recordClaudeLeaseTurn(lease.token, approvalTurnId, {
      ...(crm ? { crm: { token: crm.token, sessionId: crm.sessionId, turnId: crm.turnId } } : {}),
      ...(concierge ? { concierge: { token: concierge.token } } : {}),
    });
  }

  // One slot per finished turn. A new chat has no id yet; its slot opens when
  // the suggestion arrives (the CLI only suggests after two assistant messages).
  let suggestionToken = promptSuggestions && sessionId ? beginPromptSuggestion('claude', sessionId) : null;
  let suggestionSessionId = sessionId;
  const onPromptSuggestion = (event: any) => {
    const id = typeof event.session_id === 'string' && event.session_id ? event.session_id : nextSessionId;
    if (!id) return;
    if (suggestionToken === null || id !== suggestionSessionId) {
      suggestionToken = beginPromptSuggestion('claude', id);
      suggestionSessionId = id;
    }
    settlePromptSuggestion('claude', id, suggestionToken, cleanPromptSuggestion(event.suggestion, prompt));
  };

  const onStreamEvent = (event: any) => {
    if (event?.type === 'prompt_suggestion') {
      if (promptSuggestions) onPromptSuggestion(event);
      return;
    }
    metrics.onEvent(event);
    if (event.type === 'stream_event' && event.parent_tool_use_id) {
      const childId = String(event.parent_tool_use_id);
      if (!childActivitySeen.has(childId)) {
        childActivitySeen.add(childId);
        onEvent?.({ type: 'subagent_activity', agentId: childId, text: 'Sub-agent working…' });
      }
      return;
    }
    // Token-level text deltas (and message/tool structure) live inside
    // `stream_event` wrappers.
    if (event.type === 'stream_event') {
      const inner = event.event;
      const blockIndex = typeof inner?.index === 'number' ? inner.index : -1;
      if (inner?.type === 'message_start') {
        thinkingMessageIndex += 1;
        thinkingBlocks.clear();
        observedModel = normalizeTurnModel(inner.message?.model) || observedModel;
        // A new assistant message → the live transcript starts a fresh text bubble
        // (so tool calls slot between messages instead of merging into one).
        onEvent?.({ type: 'message' });
      } else if (inner?.type === 'content_block_start' && inner.content_block?.type === 'tool_use') {
        // Claude streams tool input as JSON deltas after the start event. Hold
        // the card until block stop so the live UI does not render `{}`.
        toolBlocks.set(blockIndex, {
          name: String(inner.content_block.name || 'tool'),
          input: inner.content_block.input ?? {},
          json: '',
          // Carried so a later tool_result can be matched back to this call.
          id: String(inner.content_block.id || ''),
        });
        const startedToolId = String(inner.content_block.id || '');
        if (startedToolId) {
          toolsInFlight.add(startedToolId);
          reportToolsInFlight();
        }
      } else if (inner?.type === 'content_block_start' && inner.content_block?.type === 'thinking') {
        thinkingBlocks.add(blockIndex);
        const text = String(inner.content_block.thinking || '');
        if (text) onEvent?.({ type: 'thinking', text, blockId: `claude:${thinkingMessageIndex}:${blockIndex}` });
      } else if (inner?.type === 'content_block_delta' && inner.delta?.type === 'text_delta') {
        const text: string = inner.delta.text || '';
        if (text) {
          accumulated += text;
          onDelta?.(text);
        }
      } else if (inner?.type === 'content_block_delta' && inner.delta?.type === 'input_json_delta') {
        const block = toolBlocks.get(blockIndex);
        if (block) block.json += String(inner.delta.partial_json || '');
      } else if (inner?.type === 'content_block_delta' && inner.delta?.type === 'thinking_delta') {
        const text = String(inner.delta.thinking || '');
        if (thinkingBlocks.has(blockIndex) && text) {
          onEvent?.({ type: 'thinking', text, blockId: `claude:${thinkingMessageIndex}:${blockIndex}` });
        }
      } else if (inner?.type === 'content_block_stop') {
        const tool = toolBlocks.get(blockIndex);
        if (tool) {
          toolBlocks.delete(blockIndex);
          const parsedInput = parseStreamedToolInput(tool.input, tool.json);
          if (tool.id) toolNamesById.set(tool.id, tool.name);
          const computerUse = computerUsePreviewEnabled() && isClaudeComputerUseTool(tool.name)
            ? runningComputerUsePresentation(parsedInput)
            : null;
          if (computerUse && tool.id) computerUseCalls.set(tool.id, computerUse);
          if (tool.name === 'Agent') {
            const input = parsedInput && typeof parsedInput === 'object' ? parsedInput as Record<string, unknown> : {};
            onEvent?.({ type: 'subagent_activity', agentId: tool.id, text: `Starting ${String(input.description || input.subagent_type || 'sub-agent')}…` });
          }
          onEvent?.({
            type: 'tool',
            name: tool.name,
            input: parsedInput,
            id: tool.id,
            ...(computerUse ? { computerUse } : {}),
          });
        }
        // Thinking is already visible from its deltas; never replay it here.
        thinkingBlocks.delete(blockIndex);
      }
      return;
    }
    // Tool results come back as `user` messages holding tool_result blocks.
    // Only MCP-UI resources are lifted out of them: the rest of a tool's
    // output is already in the transcript and does not belong in chat state.
    if (event.type === 'user') {
      for (const block of event.message?.content ?? []) {
        if (block?.type !== 'tool_result' || !block.tool_use_id) continue;
        const toolUseId = String(block.tool_use_id);
        if (toolsInFlight.delete(toolUseId)) reportToolsInFlight();
        const toolName = toolNamesById.get(toolUseId) || '';
        if (block.is_error === true && isClaudeMcpTool(toolName)
          && /(?:transport|connection) closed/i.test(claudeToolResultText(block.content))) {
          mcpTransportUnhealthy = true;
        }
        const ui = uiRefFromToolResult(block.content);
        const pendingComputerUse = computerUseCalls.get(toolUseId);
        const computerUse = pendingComputerUse
          ? materializeComputerUseResult({
              input: pendingComputerUse,
              content: block.content,
              failed: block.is_error === true,
              source: 'claude',
            })
          : null;
        if (ui || computerUse) onEvent?.({
          type: 'tool_result',
          toolUseId,
          ...(ui ? { ui } : {}),
          ...(computerUse ? { computerUse } : {}),
        });
        computerUseCalls.delete(toolUseId);
        toolNamesById.delete(toolUseId);
      }
      return;
    }
    // The CLI reports the account's live 5-hour/weekly limits from this turn's
    // response headers. Only Cortex's own Claude login shares the quota loader's account.
    if (!cliOptions.binPath && !activeProviderApiKey('claude')) {
      const rateLimitInfo = event.type === 'rate_limit_event'
        ? event.rate_limit_info
        : event.type === 'assistant' ? event.api_error_params?.rate_limit_info : undefined;
      if (rateLimitInfo) publishLiveQuotaObservation('claude', parseClaudeRateLimitInfo(rateLimitInfo));
    }
    // The `system`/init event carries the session id up front; the final
    // `result` event is authoritative for both the id and the complete text.
    if (event.type === 'system' && event.session_id) announceSession(event.session_id);
    if (event.type === 'result') {
      if (event.session_id) announceSession(event.session_id);
      if (typeof event.result === 'string') finalReply = event.result;
    }
  };

  const command = cliOptions.binPath || findClaudeBin();
  const commandArgs = [...(cliOptions.binArgsPrefix || []), ...args];
  const cliEnv = {
    ...CLAUDE_NO_AUTO_UPDATE_ENV,
    ...tradingSkillEnvironment(prompt),
    ...(promptSuggestions ? { CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: '1' } : {}),
  };
  let reusedProcess = false;
  let stdout = '';
  const debugTrace = startDebugTrace({ provider: 'claude', sessionId });
  const onTracedEvent = (event: any) => {
    debugTrace.record('stdout', event);
    onStreamEvent(event);
  };
  try {
    if (holdSession) {
      await runClaudeTurnInHeldProcess({
        onProcessChosen: (reused) => {
          reusedProcess = reused;
          debugTrace.record('spawn', reused
            ? 'Reused held Claude process (no new spawn)'
            : `${command} ${[...commandArgs, '--input-format', 'stream-json', '--replay-user-messages'].join(' ')}\ncwd: ${cwd}\nenv names: ${debugEnvNames(cliEnv as Record<string, string | undefined>).join(', ')}`);
          debugTrace.record('stdin', turnInputs.prompt);
        },
        sessionId,
        spawnKey: metrics.spawnKey,
        spawnInput: { command, args: [...commandArgs, '--input-format', 'stream-json', '--replay-user-messages'], cwd, env: claudeChildEnv(cliEnv) },
        prompt: turnInputs.prompt,
        signal,
        onEvent: onTracedEvent,
        // Only the suggestion: the turn's stream is closed, so nothing else may reach `onEvent`.
        onIdleEvent: promptSuggestions
          ? (event) => { if (event?.type === 'prompt_suggestion') onPromptSuggestion(event); }
          : undefined,
        readTranscript: (id) => claudeTranscriptFingerprint(id, slug, cwd),
        heldSessionId: () => nextSessionId,
        canHold: () => !mcpTransportUnhealthy,
      });
    } else {
      if (sessionId) await releaseHeldClaudeSession(sessionId, 'one_shot_turn');
      debugTrace.record('spawn', `${command} ${commandArgs.join(' ')}\ncwd: ${cwd}\nenv names: ${debugEnvNames(cliEnv as Record<string, string | undefined>).join(', ')}`);
      debugTrace.record('stdin', turnInputs.prompt);
      ({ stdout } = await spawnAndStream(command, commandArgs, cwd, 'Claude', cliEnv, signal, onTracedEvent, turnInputs.prompt, debugTrace));
    }
    metricsOutcome = 'completed';
  } catch (error) {
    debugTrace.record('error', (error as Error)?.message ?? String(error));
    throw error;
  } finally {
    debugTrace.setSession(nextSessionId);
    debugTrace.end(metricsOutcome === 'completed' ? 'completed' : 'failed');
    // A one-shot CLI has exited, so no suggestion can follow. A held CLI sends
    // it after `result`, while idle (see ClaudeTurnProcess.idleEventListener).
    if (suggestionToken !== null && suggestionSessionId) {
      const token = suggestionToken;
      const id = suggestionSessionId;
      if (holdSession && metricsOutcome === 'completed') {
        setTimeout(() => settlePromptSuggestion('claude', id, token, null), HELD_SUGGESTION_WAIT_MS).unref?.();
      } else {
        settlePromptSuggestion('claude', id, token, null);
      }
    }
    metrics.finish(nextSessionId, metricsOutcome, reusedProcess);
    if (lease && approvalTurnId) clearClaudeLeaseTurn(lease.token, approvalTurnId);
    if (resumabilityTimer) clearInterval(resumabilityTimer);
    computerUseCalls.clear();
    toolNamesById.clear();
  }

  const reply = finalReply ?? (accumulated || stdout.trim());

  if (!nextSessionId) {
    throw Object.assign(new Error('Could not determine new session id from Claude output'), { status: 500 });
  }

  return {
    slug: findSlugForSession(nextSessionId) || slug || cwdToSlug(cwd),
    sessionId: nextSessionId,
    reply,
    model: observedModel || normalizeTurnModel(model),
  };
}

/** Replacing the executable (any updater, inside Cortex or not) changes this, so a held CLI is not reused. */
function claudeCommandIdentity(command: string): string {
  try {
    const stat = fs.statSync(command);
    return `${command}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
  } catch {
    return command;
  }
}

function claudeTranscriptStat(sessionId: string | undefined, slug: string | undefined, cwd: string): fs.Stats | null {
  if (!sessionId) return null;
  const sessionPath = resolveSessionPath(findSlugForSession(sessionId) || slug || cwdToSlug(cwd), sessionId);
  try {
    return sessionPath ? fs.statSync(sessionPath) : null;
  } catch {
    return null;
  }
}

function claudeTranscriptBytes(sessionId: string | undefined, slug: string | undefined, cwd: string): number | null {
  return claudeTranscriptStat(sessionId, slug, cwd)?.size ?? null;
}

function claudeTranscriptFingerprint(sessionId: string | undefined, slug: string | undefined, cwd: string): string | null {
  const stat = claudeTranscriptStat(sessionId, slug, cwd);
  return stat ? `${stat.size}:${stat.mtimeMs}` : null;
}

/**
 * Runs a turn on the session's held process, or a new one, and holds the process
 * afterwards if the turn ended normally or the CLI confirmed an interrupt.
 */
async function runClaudeTurnInHeldProcess({
  sessionId,
  spawnKey,
  spawnInput,
  prompt,
  signal,
  onEvent,
  readTranscript,
  heldSessionId,
  canHold,
  onProcessChosen,
  onIdleEvent,
}: {
  onProcessChosen: (reused: boolean) => void;
  /** Events the CLI sends after this turn's `result`, while it waits for the next prompt. */
  onIdleEvent?: (event: any) => void;
  sessionId: string | undefined;
  spawnKey: string;
  spawnInput: ClaudeProcessSpawn;
  prompt: string;
  signal: AbortSignal | undefined;
  onEvent: (event: any) => void;
  readTranscript: (sessionId: string) => string | null;
  /** Read after the turn: a new session's id, or the new id after `/clear`. */
  heldSessionId: () => string | undefined;
  /** Any failed MCP transport poisons this CLI process. */
  canHold: () => boolean;
}): Promise<void> {
  const taken = sessionId ? await takeHeldClaudeProcess(sessionId, spawnKey, readTranscript(sessionId)) : null;
  const turn = (cli: ClaudeTurnProcess) => cli.runTurn({
    prompt,
    signal,
    onEvent,
    describeEvent: (event) => ({ message: claudeStreamErrorMessage(event), authFailure: isClaudeCliAuthFailureEvent(event) }),
    toError: ({ stderr, message, authFailure, exitCode }) => authFailure
      ? Object.assign(new Error(stderr || message || `Claude exited with code ${exitCode}`), { status: 401, code: CLAUDE_CLI_LOGIN_REQUIRED_CODE })
      : claudeTurnError(message, stderr, `Claude exited with code ${exitCode}`),
    toInterruptError: interruptErrorFromSignal,
  });

  let cli = taken ?? new ClaudeTurnProcess(spawnInput);
  onProcessChosen(!!taken);
  try {
    try {
      await turn(cli);
    } catch (error) {
      if (!(error instanceof ClaudeProcessGoneError)) throw error;
      cli = new ClaudeTurnProcess(spawnInput);
      onProcessChosen(false);
      await turn(cli);
    }
  } catch (error) {
    const interruptedSession = cli.interruptedCleanly ? heldSessionId() : undefined;
    if (interruptedSession && canHold()) holdClaudeProcess(interruptedSession, spawnKey, cli, () => readTranscript(interruptedSession));
    else await cli.close();
    throw error;
  }

  const held = heldSessionId();
  if (held && canHold()) {
    cli.idleEventListener = onIdleEvent ?? null;
    holdClaudeProcess(held, spawnKey, cli, () => readTranscript(held));
  } else await cli.close();
}

function isClaudeMcpTool(name: string): boolean {
  return name.startsWith('mcp__') && name.indexOf('__', 5) > 5;
}

function claudeToolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((item) => typeof item === 'string'
    ? item
    : typeof item?.text === 'string' ? item.text : '').join('\n');
}

export async function compactClaudeTurn({
  cwd,
  sessionId,
  focus,
  signal,
}: {
  cwd: string;
  sessionId: string;
  focus?: string;
  signal?: AbortSignal;
}): Promise<void> {
  ensureClaudeCliLoggedIn();
  const command = focus?.trim() ? `/compact ${focus.trim()}` : '/compact';
  const args = [
    '-p',
    '--resume', sessionId,
    '--output-format', 'stream-json',
    '--verbose',
    '--dangerously-skip-permissions',
    '--settings', withClaudeProviderAuthSettings(claudeTradingSkillSettings('')),
    ...claudeBuilderWorkspaceSettingArgs(cwd),
    '--',
    command,
  ];
  let providerError = '';
  await ensureClaudeLoginFresh();
  await releaseHeldClaudeSession(sessionId, 'compact');
  await spawnAndStream(findClaudeBin(), args, cwd, 'Claude', CLAUDE_NO_AUTO_UPDATE_ENV, signal, (event) => {
    const message = claudeStreamErrorMessage(event);
    if (event?.type === 'result' && event?.is_error === true) providerError = message || 'Claude context compression failed.';
  });
  if (providerError) throw Object.assign(new Error(providerError), { status: 502 });
}

function parseStreamedToolInput(initialInput: unknown, json: string): unknown {
  const trimmed = json.trim();
  if (!trimmed) return initialInput ?? {};
  try {
    return JSON.parse(trimmed);
  } catch {
    return initialInput ?? trimmed;
  }
}

/**
 * A context or capacity failure keeps the CLI's own sentence (stderr may hold
 * unrelated warnings) and a code the chat can offer a next step for.
 */
export function claudeTurnError(message: string | undefined, stderr: string, fallback: string): Error {
  const code = turnLimitCodeFromMessage(message) ?? turnLimitCodeFromMessage(stderr);
  const text = code && turnLimitCodeFromMessage(message) ? message! : stderr || message || fallback;
  return Object.assign(new Error(text), { status: 500, ...(code ? { code } : {}) });
}

function claudeStreamErrorMessage(event: any): string {
  const result = typeof event?.result === 'string' ? event.result.trim() : '';
  if (event?.type === 'result' && event?.is_error === true && result) return result;

  const error = typeof event?.error === 'string' ? event.error.trim() : '';
  if (error && error !== 'rate_limit') return error;
  // Only CLI-synthesized API error messages carry an error marker. Ordinary
  // assistant prose is reply content: reading it as the failure text let a
  // reply that merely mentioned "401" raise the Claude sign-in gate.
  if (!error && event?.isApiErrorMessage !== true) return '';

  const content = event?.message?.content;
  if (Array.isArray(content)) {
    for (const block of content) {
      const text = typeof block?.text === 'string' ? block.text.trim() : '';
      if (text) return text;
    }
  }

  return '';
}

// CLI-authored proof that the stored login no longer works (a revoked or
// unrefreshable token). `claude auth status` only reads the stored
// credentials, so it still reports signed in; these signals raise the
// sign-in gate on their own instead of waiting for a re-probe.
const CLAUDE_CLI_AUTH_FAILURE_RESULT = /please run \/login|oauth token (?:has expired|revoked)/i;

function isClaudeCliAuthFailureEvent(event: any): boolean {
  if (event?.type === 'assistant' && event?.error === 'authentication_failed') return true;
  return event?.type === 'result'
    && event?.is_error === true
    && typeof event?.result === 'string'
    && CLAUDE_CLI_AUTH_FAILURE_RESULT.test(event.result);
}

// Spawns the CLI and parses its stdout as JSONL, invoking `onEvent` for each
// complete line as it arrives (line-buffered so a JSON object split across two
// chunks is only parsed once whole). Non-JSON lines are ignored. Resolves with
// the full raw stdout once the process exits cleanly. `stdinText`, when given,
// is written to the CLI's stdin and closed (print mode reads its prompt there).
function claudeChildEnv(env: Partial<NodeJS.ProcessEnv>): NodeJS.ProcessEnv {
  return scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({
    ...process.env,
    ...env,
    CORTEX_BROWSER_CAPABILITY_SECRET: undefined,
  })) as NodeJS.ProcessEnv;
}

function spawnAndStream(
  command: string,
  args: string[],
  cwd: string,
  label: string,
  env: Partial<NodeJS.ProcessEnv>,
  signal: AbortSignal | undefined,
  onEvent: (event: any) => void,
  stdinText?: string,
  debugTrace?: DebugTraceHandle,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Detach on POSIX so the CLI leads its own process group and a stop can signal
    // the whole tree (the CLI spawns bash tools and MCP server children) — not just
    // the top process. Windows has no process groups; kill the tree with taskkill
    // /T instead. Mirrors the Codex app-server teardown.
    const isWin = process.platform === 'win32';
    const proc = spawn(command, args, {
      cwd,
      env: claudeChildEnv(env),
      stdio: [stdinText === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      detached: !isWin,
      windowsHide: true,
    });
    if (stdinText !== undefined && proc.stdin) {
      // A CLI that exits before draining stdin (bad flag, auth failure) raises
      // EPIPE here; its exit code and stderr already report the real failure.
      proc.stdin.on('error', () => {});
      proc.stdin.end(stdinText, 'utf8');
    }
    let stdout = '';
    let stderr = '';
    let buffer = '';
    let cliErrorMessage = '';
    let cliAuthFailure = false;
    // Set when the user stops the turn: kill the CLI and its children (SIGTERM,
    // then SIGKILL if the group lingers) and reject with InterruptError so callers
    // unwind quietly instead of treating the non-zero exit as a crash.
    let interrupted = false;
    let killTimer: NodeJS.Timeout | undefined;
    const killTree = (signalName: 'SIGTERM' | 'SIGKILL') => {
      const pid = proc.pid;
      if (isWin) {
        if (pid) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
        else { try { proc.kill(); } catch { /* already gone */ } }
        return;
      }
      try {
        if (pid) process.kill(-pid, signalName); // negative pid → whole group
        else proc.kill(signalName);
      } catch {
        try { proc.kill(signalName); } catch { /* already gone */ }
      }
    };
    const onAbort = () => {
      interrupted = true;
      killTree('SIGTERM');
      killTimer = setTimeout(() => killTree('SIGKILL'), 2000);
      killTimer.unref?.();
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    const drain = (flush = false) => {
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        emit(line);
      }
      if (flush && buffer.trim()) {
        emit(buffer);
        buffer = '';
      }
    };
    const emit = (line: string) => {
      if (!line.trim()) return;
      try {
        const event = JSON.parse(line);
        const message = claudeStreamErrorMessage(event);
        if (message) cliErrorMessage = message;
        if (isClaudeCliAuthFailureEvent(event)) cliAuthFailure = true;
        onEvent(event);
      } catch {
        // Partial or non-JSON line — ignore.
      }
    };

    const cleanup = () => {
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
    };

    // Both are piped above; only stdin's mode varies, which widens their types.
    proc.stdout!.on('data', (d: Buffer) => { stdout += d; buffer += d; drain(); });
    proc.stderr!.on('data', (d: Buffer) => { stderr += d; debugTrace?.record('stderr', d.toString()); });
    proc.on('close', (code: number | null) => {
      debugTrace?.record('exit', `exit code ${code}`);
      drain(true);
      cleanup();
      if (interrupted) {
        reject(interruptErrorFromSignal(signal));
        return;
      }
      if (code !== 0) {
        reject(cliAuthFailure
          ? Object.assign(
            new Error(stderr.trim() || cliErrorMessage || `${label} exited with code ${code}`),
            { status: 401, code: activeProviderApiKey('claude') ? CLAUDE_API_KEY_INVALID_CODE : CLAUDE_CLI_LOGIN_REQUIRED_CODE },
          )
          : claudeTurnError(cliErrorMessage, stderr.trim(), `${label} exited with code ${code}`));
        return;
      }
      resolve({ stdout, stderr });
    });
    proc.on('error', (e: Error) => {
      cleanup();
      reject(interrupted ? interruptErrorFromSignal(signal) : Object.assign(e, { status: 500 }));
    });
  });
}

function claudeApprovalSettings(turnId: string, baseUrl: string, permissionMode: string): string {
  // HTTP hook: the CLI posts straight to the Cortex server. A command hook would
  // spawn the packaged Electron binary on every tool call, which flashes a
  // second Dock tile on macOS.
  const url = new URL('/api/approvals/hook', baseUrl);
  url.searchParams.set('turnId', turnId);
  url.searchParams.set('mode', permissionMode);
  return JSON.stringify({
    hooks: {
      PreToolUse: [
        {
          matcher: '*',
          hooks: [{ type: 'http', url: url.toString() }],
        },
      ],
    },
  });
}

export function claudeApprovalHookCommand(
  nodeBin: string,
  hookPath: string,
  options: {
    electronNodeBin?: string;
    platform?: NodeJS.Platform;
  } = {},
): string {
  const platform = options.platform || process.platform;
  const electronNodeBin = options.electronNodeBin ?? process.env.CORTEX_NODE_BIN;
  const usesPackagedElectron = !!electronNodeBin
    && path.resolve(nodeBin) === path.resolve(electronNodeBin);
  if (platform === 'win32') {
    const command = `${windowsShellQuote(nodeBin)} ${windowsShellQuote(hookPath)}`;
    return usesPackagedElectron
      ? `set "ELECTRON_RUN_AS_NODE=1"&& ${command}`
      : command;
  }
  const command = `${shellQuote(nodeBin)} ${shellQuote(hookPath)}`;
  return usesPackagedElectron
    ? `ELECTRON_RUN_AS_NODE=1 ${command}`
    : command;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function windowsShellQuote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

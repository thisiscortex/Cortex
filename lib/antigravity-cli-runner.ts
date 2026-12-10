import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'child_process';
import { AI_TRADER_PRODUCT_ID, REPORT_WEB_PRODUCT_ID, W3I_HEDGE_FUND_PRODUCT_ID } from './appstore';
import { aiTraderMcpSpawnSpec, type AiTraderMcpSpawnSpec } from './ai-trader-mcp';
import { w3iHedgeFundMcpSpawnSpec, type W3iHedgeFundMcpSpawnSpec } from './w3i-hedge-fund-mcp';
import { SWEET_WALLET_DASHBOARD_MCP_NAME, sweetWalletDashboardMcpSpawnSpec, type SweetWalletDashboardMcpSpawnSpec } from './sweet-wallet-dashboard-mcp';
import { REPORT_WEB_MCP_NAME, reportWebMcpSpawnSpec, type ReportWebMcpSpawnSpec } from './report-web-mcp';
import { installedAppMcpSpecs, type AppMcpSpec } from './appstore/engine/mcp';
import { crmMcpSpawnSpec, type CrmMcpSpawnSpec } from './comp-crm/mcp';
import {
  LOCAL_CONCIERGE_MCP_NAME,
  localConciergeMcpSpawnSpec,
  scrubLocalConciergeProviderEnvironment,
  type LocalConciergeMcpSpawnSpec,
} from './local-concierge/mcp';
import { computerControlSpawnSpec, type ComputerControlSpawnSpec } from './computer-control';
import { CORTEX_BUILDER_MCP_NAME, cortexBuilderMcpSpawnSpec, type CortexBuilderMcpSpawnSpec } from './cortex-builder-mcp';
import { CORTEX_CONTEXT_MCP_NAME, cortexContextMcpSpawnSpec, type CortexContextMcpSpawnSpec } from './cortex-context-mcp';
import { CORTEX_MCP_NAME, cortexMcpSpawnSpec, type CortexMcpSpawnSpec } from './cortex-mcp';
import { nativeAutomationMcpSpawnSpec, type NativeAutomationMcpSpawnSpec } from './native-automation-mcp';
import { withRuntimeMemory } from './browser-memory';
import { invalidateAntigravityCaches, isAntigravityReadOnlySessionId } from './antigravity-store';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { interruptErrorFromSignal } from './interrupt-registry';
import {
  ANTIGRAVITY_CLI_BRAIN_DIR,
  ANTIGRAVITY_CLI_CACHE_FILE,
  ANTIGRAVITY_CLI_CONVERSATIONS_DIR,
  AGY_NO_AUTO_UPDATE_ENV,
  findAgyBin,
} from './paths';
import { ensureAgyReady } from './antigravity-cli-auth';
import { cwdToSlug } from './sessions';
import { loadSettings } from './settings';
import { normalizeTurnModel } from './turn-model';
import type { RunTurnInput, RunTurnResult } from './engines/types';
import { antigravityMcpCreatorGuidance } from './antigravity-mcp-manager';
import { acquireAntigravityMcpConfig, setAntigravityPersistentConfigOverlay } from './antigravity-mcp-config-lock';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ANSI_RE = /\x1B\[[0-9;?]*[A-Za-z]/g;
const ANTIGRAVITY_MCP_CONFIG_FILE = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
const COMPUTER_CONTROL_SERVER_NAME = 'computer_control';
const AI_TRADER_SERVER_NAME = 'ai_trader';
const W3I_HEDGE_FUND_SERVER_NAME = 'w3i_hedge_fund';
const NATIVE_AUTOMATION_SERVER_NAME = 'cortex_automations';
const CRM_SERVER_NAME = 'crm';
// The Local Concierge sidecar capability can be serialized in this provider
// configuration while a turn is running. Keep the file owner-only for that
// interval, even when the user had a more permissive pre-existing config.
const PRIVATE_MCP_CONFIG_MODE = 0o600;

/**
 * Runs one Antigravity turn by driving the `agy` CLI headlessly — the same
 * shape as the Claude/Codex engines. `agy` owns its own Google-account
 * subscription auth, so there is no API key or proxy involved.
 *
 *   agy -p <prompt> --model <m> [--conversation <id>] --add-dir <cwd> \
 *       (--dangerously-skip-permissions | --mode plan) --log-file <tmp>
 *
 * The reply is the CLI's stdout; the conversation id (for resume) is recovered
 * from the run's log file, falling back to agy's per-cwd conversation cache.
 */
export async function runAgyTurn(input: RunTurnInput): Promise<RunTurnResult> {
  if (isAntigravityReadOnlySessionId(input.sessionId)) {
    throw Object.assign(
      new Error('Imported Antigravity app transcripts are read-only. Start a new Antigravity CLI session to continue.'),
      { status: 409, code: 'antigravity_session_read_only' },
    );
  }
  await ensureAgyReady();

  const resumeId = input.sessionId?.trim() || null;
  const cwd = input.cwd || (resumeId ? cwdForConversation(resumeId) : null) || path.join(os.homedir(), 'cortex-antigravity');
  fs.mkdirSync(cwd, { recursive: true });

  const logFile = path.join(os.tmpdir(), `agy-${Date.now()}-${Math.random().toString(36).slice(2)}.log`);

  // Antigravity does not expose a separate system-instruction flag. Preserve
  // Cortex capability guidance as hidden prompt memory for this provider only;
  // Claude, Codex, Local Codex, and Grok use their native higher-priority roles.
  const systemPrompt = [input.systemPrompt, antigravityMcpCreatorGuidance(input.prompt)].filter(Boolean).join('\n\n');
  const prompt = systemPrompt
    ? withRuntimeMemory(input.prompt, systemPrompt)
    : input.prompt;
  const args = ['-p', prompt, '--add-dir', cwd, '--log-file', logFile];
  if (input.model && input.model !== 'default') args.push('--model', input.model);
  if (resumeId) args.push('--conversation', resumeId);
  if (input.permissionMode === 'plan') args.push('--mode', 'plan');
  else args.push('--dangerously-skip-permissions');

  const computerControlSpec = input.computerControl
    ? computerControlSpawnSpec(resumeId || input.approvalTurnId || 'new-antigravity-session', input.sessionIdentity, { enableCuaMutation: input.computerControlCuaMutation })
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
  const appMcpSpecs = installedAppMcpSpecs({ provider: 'antigravity', enabledAppIds: input.appMcps, permissionMode: input.permissionMode, chromeDevToolsTarget: input.cortexContext?.chromeDevToolsTarget, sessionIdentity: input.sessionIdentity, origin: input.cortexContext?.origin, approvalTurnId: input.approvalTurnId });
  const crmSpec = crmMcpSpawnSpec(input.crm);
  const conciergeSpec = localConciergeMcpSpawnSpec(input.concierge);
  const cortexBuilderSpec = input.cortexBuilder ? cortexBuilderMcpSpawnSpec() : null;
  const cortexContextSpec = input.cortexContext ? cortexContextMcpSpawnSpec(input.cortexContext) : null;
  const cortexSpec = input.cortexContext ? cortexMcpSpawnSpec(input.cortexContext) : null;
  const nativeAutomationSpec = nativeAutomationMcpSpawnSpec({
    provider: 'antigravity',
    cwd,
    slug: cwdToSlug(cwd),
    sessionId: resumeId || undefined,
    model: input.model,
    reasoning: input.reasoning,
  });
  // A cwd may already point at an older conversation before this new process
  // starts. Only accept a cache value if it changes during this run; the log is
  // authoritative and may expose the new id earlier. Both the baseline and the
  // probe start only once this turn holds the MCP config lock (below): turns
  // queued behind another one must not mistake its new conversation for theirs.
  let cachedConversationBeforeRun: string | null = null;
  let discoveredConversationId = resumeId;
  let resumableConversationId: string | null = null;
  let readinessTimer: NodeJS.Timeout | undefined;
  const probeReadiness = () => {
    const loggedId = conversationIdFromLog(logFile);
    const cachedId = latestConversationForCwd(cwd);
    const changedCachedId = cachedId && cachedId !== cachedConversationBeforeRun ? cachedId : null;
    const nextId = discoveredConversationId || loggedId || changedCachedId;
    if (!nextId) return;
    if (discoveredConversationId !== nextId) {
      discoveredConversationId = nextId;
      input.control?.onSessionIdentified?.(nextId);
    }
    if (resumableConversationId === nextId) return;
    const persisted = [
      path.join(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, `${nextId}.db`),
      path.join(ANTIGRAVITY_CLI_BRAIN_DIR, nextId, '.system_generated', 'logs', 'transcript.jsonl'),
    ].some((file) => {
      try { return fs.statSync(file).size > 0; } catch { return false; }
    });
    if (!persisted) return;
    resumableConversationId = nextId;
    input.control?.onSessionResumable?.(nextId);
    if (readinessTimer) {
      clearInterval(readinessTimer);
      readinessTimer = undefined;
    }
  };

  if (resumeId) {
    input.control?.onSessionIdentified?.(resumeId);
    // Existing CLI conversation IDs have already crossed the persistence
    // boundary; the engine's normal resume error remains authoritative if a
    // caller supplies a stale ID.
    resumableConversationId = resumeId;
    input.control?.onSessionResumable?.(resumeId);
  }

  let reply: string;
  try {
    reply = await withTemporaryCortexMcps(computerControlSpec, aiTraderSpec, w3iHedgeFundSpec, sweetWalletDashboardSpec, reportWebSpec, crmSpec, conciergeSpec, nativeAutomationSpec, cortexBuilderSpec, cortexContextSpec, cortexSpec, appMcpSpecs, () => {
      // Lock held: no other Antigravity turn is running, so a conversation that appears now is ours.
      if (!resumeId) {
        cachedConversationBeforeRun = latestConversationForCwd(cwd);
        readinessTimer = setInterval(probeReadiness, 50);
        readinessTimer.unref?.();
      }
      return spawnAgy(findAgyBin(), args, cwd, input);
    });
    probeReadiness();
  } finally {
    if (readinessTimer) clearInterval(readinessTimer);
    try { fs.rmSync(logFile, { force: true }); } catch { /* best-effort */ }
    // listProjects/getProjectDirectory may have cached the pre-turn inventory
    // while app-service readiness was preparing. Agy has now created or
    // appended provider-owned files, so every readback must rediscover them.
    invalidateAntigravityCaches();
  }

  const finalCachedId = latestConversationForCwd(cwd);
  const conversationId = resumeId
    || discoveredConversationId
    || (finalCachedId && finalCachedId !== cachedConversationBeforeRun ? finalCachedId : null);

  if (!conversationId) {
    throw Object.assign(new Error('Could not determine the Antigravity conversation id from the agy run.'), { status: 502 });
  }

  input.control?.onSessionIdentified?.(conversationId);
  input.control?.onSessionResumable?.(conversationId);

  return {
    slug: cwdToSlug(cwd),
    sessionId: conversationId,
    reply,
    model: normalizeTurnModel(input.model),
  };
}

function spawnAgy(command: string, args: string[], cwd: string, input: RunTurnInput): Promise<string> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const proc = spawn(command, args, {
      cwd,
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({
        ...process.env,
        ...AGY_NO_AUTO_UPDATE_ENV,
        CORTEX_BROWSER_CAPABILITY_SECRET: undefined,
      })),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWin,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let accumulated = '';
    let sawMessage = false;
    let interrupted = false;
    let killTimer: NodeJS.Timeout | undefined;

    const killTree = (signalName: 'SIGTERM' | 'SIGKILL') => {
      const pid = proc.pid;
      if (isWin) {
        if (pid) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
        else { try { proc.kill(); } catch { /* gone */ } }
        return;
      }
      try {
        if (pid) process.kill(-pid, signalName);
        else proc.kill(signalName);
      } catch {
        try { proc.kill(signalName); } catch { /* gone */ }
      }
    };
    const onAbort = () => {
      interrupted = true;
      killTree('SIGTERM');
      killTimer = setTimeout(() => killTree('SIGKILL'), 2000);
      killTimer.unref?.();
    };
    if (input.signal) {
      if (input.signal.aborted) onAbort();
      else input.signal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      const clean = text.replace(ANSI_RE, '').replace(/\r/g, '');
      if (clean) {
        if (!sawMessage) {
          input.onEvent?.({ type: 'message' });
          sawMessage = true;
        }
        accumulated += clean;
        input.onDelta?.(clean);
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });

    const cleanup = () => {
      if (killTimer) clearTimeout(killTimer);
      input.signal?.removeEventListener('abort', onAbort);
    };

    proc.on('close', (code: number | null) => {
      cleanup();
      if (interrupted) { reject(interruptErrorFromSignal(input.signal)); return; }
      if (code !== 0) {
        reject(Object.assign(new Error(stderr.trim() || stdout.trim() || `agy exited with code ${code}`), { status: 500 }));
        return;
      }
      resolve((accumulated || stdout).replace(ANSI_RE, '').replace(/\r/g, '').trim());
    });
    proc.on('error', (e: Error) => {
      cleanup();
      reject(interrupted ? interruptErrorFromSignal(input.signal) : Object.assign(e, { status: 500 }));
    });
  });
}

export async function withTemporaryCortexMcps<T>(
  computerControl: ComputerControlSpawnSpec | null,
  aiTrader: AiTraderMcpSpawnSpec | null,
  w3iHedgeFund: W3iHedgeFundMcpSpawnSpec | null,
  sweetWalletDashboard: SweetWalletDashboardMcpSpawnSpec | null,
  reportWeb: ReportWebMcpSpawnSpec | null,
  crm: CrmMcpSpawnSpec | null,
  concierge: LocalConciergeMcpSpawnSpec | null,
  nativeAutomation: NativeAutomationMcpSpawnSpec | null,
  cortexBuilder: CortexBuilderMcpSpawnSpec | null,
  cortexContext: CortexContextMcpSpawnSpec | null,
  cortex: CortexMcpSpawnSpec | null,
  appMcps: AppMcpSpec[],
  run: () => Promise<T>,
): Promise<T> {
  // Plain turns share the config lock and remove stale app-owned chart tools.
  const release = await acquireAntigravityMcpConfig();
  let previous: PreviousMcpConfigFile | null = null;
  try {
    previous = readMcpConfigFile();
    writeMcpConfigFile(mergeCortexMcps(previous.text, computerControl, aiTrader, w3iHedgeFund, sweetWalletDashboard, reportWeb, crm, concierge, nativeAutomation, cortexBuilder, cortexContext, cortex, appMcps));
    setAntigravityPersistentConfigOverlay({
      read: () => previous?.text || '{}',
      mutate: operation => {
        const temporary = readMcpConfigFile();
        try {
          writeMcpConfigFile(previous?.bytes || '{}', previous?.mode ?? PRIVATE_MCP_CONFIG_MODE);
          const result = operation();
          previous = readMcpConfigFile();
          return result;
        } finally { restoreMcpConfigFile(temporary); }
      },
    });
    return await run();
  } finally {
    setAntigravityPersistentConfigOverlay(undefined);
    try {
      if (previous) restoreMcpConfigFile(previous);
    } finally {
      release();
    }
  }
}

interface PreviousMcpConfigFile {
  existed: boolean;
  text: string;
  /** Exact prior bytes; `text` is only the temporary merge input. */
  bytes: Buffer | null;
  mode: number | null;
}

function readMcpConfigFile(): PreviousMcpConfigFile {
  try {
    // Do not place a bearer into a path that resolves through a user-controlled
    // symlink or special file. Treat only a normal pre-existing config as
    // restorable state.
    const stat = fs.lstatSync(ANTIGRAVITY_MCP_CONFIG_FILE);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error('Refusing to temporarily modify a non-regular Antigravity MCP config file.');
    }
    const bytes = fs.readFileSync(ANTIGRAVITY_MCP_CONFIG_FILE);
    return {
      existed: true,
      text: bytes.toString('utf8'),
      bytes,
      mode: stat.mode & 0o7777,
    };
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { existed: false, text: '', bytes: null, mode: null };
    throw error;
  }
}

function writeMcpConfigFile(data: string | Buffer, finalMode = PRIVATE_MCP_CONFIG_MODE): void {
  fs.mkdirSync(path.dirname(ANTIGRAVITY_MCP_CONFIG_FILE), { recursive: true, mode: 0o700 });
  // Open the final component without following a replacement symlink. The
  // preflight lstat above documents intent, but it alone would leave a
  // check-then-write race between an existing config and a bearer write.
  const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
  const fd = fs.openSync(
    ANTIGRAVITY_MCP_CONFIG_FILE,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | noFollow,
    PRIVATE_MCP_CONFIG_MODE,
  );
  try {
    if (!fs.fstatSync(fd).isFile()) {
      throw new Error('Refusing to temporarily modify a non-regular Antigravity MCP config file.');
    }
    // Existing configs can be group/world-readable. Restrict first, before
    // writing the temporary MCP environment containing the bearer.
    fs.fchmodSync(fd, PRIVATE_MCP_CONFIG_MODE);
    fs.writeFileSync(fd, data);
    // New paths are subject to umask; force private mode while active. On
    // restoration this runs only after the original bytes have replaced the cap.
    fs.fchmodSync(fd, finalMode);
  } finally {
    fs.closeSync(fd);
  }
}

function restoreMcpConfigFile(previous: PreviousMcpConfigFile): void {
  if (previous.existed && previous.bytes && previous.mode !== null) writeMcpConfigFile(previous.bytes, previous.mode);
  else fs.rmSync(ANTIGRAVITY_MCP_CONFIG_FILE, { force: true });
}

function mergeCortexMcps(
  text: string,
  computerControl: ComputerControlSpawnSpec | null,
  aiTrader: AiTraderMcpSpawnSpec | null,
  w3iHedgeFund: W3iHedgeFundMcpSpawnSpec | null,
  sweetWalletDashboard: SweetWalletDashboardMcpSpawnSpec | null,
  reportWeb: ReportWebMcpSpawnSpec | null,
  crm: CrmMcpSpawnSpec | null,
  concierge: LocalConciergeMcpSpawnSpec | null,
  nativeAutomation: NativeAutomationMcpSpawnSpec | null,
  cortexBuilder: CortexBuilderMcpSpawnSpec | null,
  cortexContext: CortexContextMcpSpawnSpec | null,
  cortex: CortexMcpSpawnSpec | null,
  appMcps: AppMcpSpec[],
): string {
  let parsed: any = {};
  try {
    parsed = text.trim() ? JSON.parse(text) : {};
  } catch {
    parsed = {};
  }
  const next = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  const mcpServers = next.mcpServers && typeof next.mcpServers === 'object' && !Array.isArray(next.mcpServers)
    ? { ...next.mcpServers }
    : {};
  delete mcpServers[AI_TRADER_SERVER_NAME];
  if (computerControl) {
    mcpServers[COMPUTER_CONTROL_SERVER_NAME] = {
      command: computerControl.nodeBin,
      args: [computerControl.serverPath],
      env: computerControl.env,
    };
  }
  if (aiTrader) {
    mcpServers[AI_TRADER_SERVER_NAME] = {
      command: aiTrader.nodeBin,
      args: [aiTrader.serverPath],
      env: aiTrader.env,
    };
  }
  if (w3iHedgeFund) {
    mcpServers[W3I_HEDGE_FUND_SERVER_NAME] = {
      command: w3iHedgeFund.nodeBin,
      args: [w3iHedgeFund.serverPath],
      env: w3iHedgeFund.env,
    };
  }
  if (sweetWalletDashboard) {
    mcpServers[SWEET_WALLET_DASHBOARD_MCP_NAME] = {
      command: sweetWalletDashboard.nodeBin,
      args: [sweetWalletDashboard.serverPath],
      env: sweetWalletDashboard.env,
    };
  }
  if (reportWeb) {
    mcpServers[REPORT_WEB_MCP_NAME] = {
      command: reportWeb.nodeBin,
      args: [reportWeb.serverPath],
      env: reportWeb.env,
    };
  }
  if (crm) {
    mcpServers[CRM_SERVER_NAME] = {
      command: crm.nodeBin,
      args: [crm.serverPath],
      env: crm.env,
    };
  }
  if (concierge) {
    mcpServers[LOCAL_CONCIERGE_MCP_NAME] = {
      command: concierge.nodeBin,
      args: [concierge.serverPath],
      env: concierge.env,
    };
  }
  if (nativeAutomation) {
    mcpServers[NATIVE_AUTOMATION_SERVER_NAME] = {
      command: nativeAutomation.nodeBin,
      args: [nativeAutomation.serverPath],
      env: nativeAutomation.env,
    };
  }
  if (cortexBuilder) {
    mcpServers[CORTEX_BUILDER_MCP_NAME] = {
      command: cortexBuilder.nodeBin,
      args: [cortexBuilder.serverPath],
      env: cortexBuilder.env,
    };
  }
  if (cortexContext) {
    mcpServers[CORTEX_CONTEXT_MCP_NAME] = {
      command: cortexContext.nodeBin,
      args: [cortexContext.serverPath],
      env: cortexContext.env,
    };
  }
  if (cortex) {
    mcpServers[CORTEX_MCP_NAME] = {
      command: cortex.nodeBin,
      args: cortex.args,
      env: cortex.env,
    };
  }
  for (const spec of appMcps) {
    mcpServers[spec.name] = { command: spec.nodeBin, args: [spec.serverPath], env: spec.env };
  }
  return JSON.stringify({ ...next, mcpServers }, null, 2) + '\n';
}

function conversationIdFromLog(logFile: string): string | null {
  try {
    return fs.readFileSync(logFile, 'utf8').match(UUID_RE)?.[0] || null;
  } catch {
    return null;
  }
}

// agy records the most recent conversation per working directory here.
function readCwdConversationCache(): Record<string, string> {
  try {
    const parsed = JSON.parse(fs.readFileSync(ANTIGRAVITY_CLI_CACHE_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function latestConversationForCwd(cwd: string): string | null {
  const cache = readCwdConversationCache();
  return cache[cwd] || cache[path.resolve(cwd)] || null;
}

function cwdForConversation(conversationId: string): string | null {
  for (const [cwd, id] of Object.entries(readCwdConversationCache())) {
    if (id === conversationId) return cwd;
  }
  return null;
}

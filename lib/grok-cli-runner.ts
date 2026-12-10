import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { AI_TRADER_PRODUCT_ID, REPORT_WEB_PRODUCT_ID, W3I_HEDGE_FUND_PRODUCT_ID } from './appstore';
import { aiTraderMcpSpawnSpec, type AiTraderMcpSpawnSpec } from './ai-trader-mcp';
import { w3iHedgeFundMcpSpawnSpec, type W3iHedgeFundMcpSpawnSpec } from './w3i-hedge-fund-mcp';
import { sweetWalletDashboardMcpSpawnSpec, type SweetWalletDashboardMcpSpawnSpec } from './sweet-wallet-dashboard-mcp';
import { reportWebMcpSpawnSpec, type ReportWebMcpSpawnSpec } from './report-web-mcp';
import { installedAppMcpSpecs, type AppMcpSpec } from './appstore/engine/mcp';
import { crmMcpSpawnSpec, type CrmMcpSpawnSpec } from './comp-crm/mcp';
import {
  LOCAL_CONCIERGE_MCP_NAME,
  localConciergeMcpSpawnSpec,
  scrubLocalConciergeProviderEnvironment,
  type LocalConciergeMcpSpawnSpec,
} from './local-concierge/mcp';
import { computerControlSpawnSpec, type ComputerControlSpawnSpec } from './computer-control';
import { cortexBuilderMcpSpawnSpec, type CortexBuilderMcpSpawnSpec } from './cortex-builder-mcp';
import { cortexContextMcpSpawnSpec, type CortexContextMcpSpawnSpec } from './cortex-context-mcp';
import { cortexMcpSpawnSpec, type CortexMcpSpawnSpec } from './cortex-mcp';
import { nativeAutomationMcpSpawnSpec, type NativeAutomationMcpSpawnSpec } from './native-automation-mcp';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { ensureGrokReady, type GrokCliLaunchOptions } from './grok-cli-auth';
import { runGrokAcpTurn } from './grok-acp-runner';
import { cwdForGrokSession, invalidateGrokCaches } from './grok-store';
import { interruptErrorFromSignal } from './interrupt-registry';
import { findGrokBin, GROK_CLI_CONFIG_FILE, GROK_CLI_HOME, GROK_CLI_SESSIONS_DIR } from './paths';
import { cwdToSlug } from './sessions';
import { loadSettings } from './settings';
import { normalizeTurnModel } from './turn-model';
import type { RunTurnInput, RunTurnResult, TurnStreamEvent } from './engines/types';

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const COMPUTER_CONTROL_TABLE = 'mcp_servers.computer_control';
const AI_TRADER_TABLE = 'mcp_servers.ai_trader';
const W3I_HEDGE_FUND_TABLE = 'mcp_servers.w3i_hedge_fund';
const SWEET_WALLET_DASHBOARD_TABLE = 'mcp_servers.sweet_wallet_dashboard';
const REPORT_WEB_TABLE = 'mcp_servers.web3_accountant';
const CRM_TABLE = 'mcp_servers.crm';
const LOCAL_CONCIERGE_TABLE = `mcp_servers.${LOCAL_CONCIERGE_MCP_NAME}`;
const NATIVE_AUTOMATION_TABLE = 'mcp_servers.cortex_automations';
const CORTEX_BUILDER_TABLE = 'mcp_servers.cortex_builder';
const CORTEX_CONTEXT_TABLE = 'mcp_servers.cortex_context';
const CORTEX_TABLE = 'mcp_servers.cortex';
// The Local Concierge sidecar capability can be serialized in this provider
// configuration while a turn is running. Keep the file owner-only for that
// interval, even when the user had a more permissive pre-existing config.
const PRIVATE_MCP_CONFIG_MODE = 0o600;
// Next bundles new/resumed routes separately; every turn shares this lock.
const mcpConfigHost = globalThis as typeof globalThis & { __cortexGrokMcpConfigQueue?: Promise<void> };

export async function runGrokTurn(input: RunTurnInput, cliOptions: GrokCliLaunchOptions = {}): Promise<RunTurnResult> {
  await ensureGrokReady(cliOptions);
  const messenger = input.messengerPolicy;

  const resumeId = input.sessionId?.trim() || null;
  const sessionId = resumeId || randomUUID();
  const requestedCwd = input.cwd || (resumeId ? cwdForGrokSession(resumeId) : null) || path.join(os.homedir(), 'cortex-grok');
  fs.mkdirSync(requestedCwd, { recursive: true });
  // Keep the returned slug aligned with the cwd Grok persists. This matters on
  // systems such as macOS where /tmp resolves to /private/tmp.
  let cwd = requestedCwd;
  try { cwd = fs.realpathSync.native(requestedCwd); } catch { /* use the requested path */ }

  const spec = !messenger && input.computerControl
    ? computerControlSpawnSpec(sessionId || input.approvalTurnId || 'new-grok-session', input.sessionIdentity, { enableCuaMutation: input.computerControlCuaMutation })
    : null;
  const aiTraderSpec = !messenger && loadSettings().installedProducts[AI_TRADER_PRODUCT_ID] === true
    ? aiTraderMcpSpawnSpec(input.prompt)
    : null;
  const w3iHedgeFundSpec = !messenger && loadSettings().installedProducts[W3I_HEDGE_FUND_PRODUCT_ID] === true
    ? w3iHedgeFundMcpSpawnSpec()
    : null;
  const sweetWalletDashboardSpec = messenger ? null : sweetWalletDashboardMcpSpawnSpec();
  const reportWebSpec = !messenger && loadSettings().installedProducts[REPORT_WEB_PRODUCT_ID] === true
    ? reportWebMcpSpawnSpec()
    : null;
  const appMcpSpecs = messenger ? [] : installedAppMcpSpecs({ provider: 'grok', enabledAppIds: input.appMcps, permissionMode: input.permissionMode, chromeDevToolsTarget: input.cortexContext?.chromeDevToolsTarget, sessionIdentity: input.sessionIdentity, origin: input.cortexContext?.origin, approvalTurnId: input.approvalTurnId });
  const crmSpec = messenger ? null : crmMcpSpawnSpec(input.crm);
  const conciergeSpec = messenger ? null : localConciergeMcpSpawnSpec(input.concierge);
  const cortexBuilderSpec = !messenger && input.cortexBuilder ? cortexBuilderMcpSpawnSpec() : null;
  const cortexContextSpec = !messenger && input.cortexContext ? cortexContextMcpSpawnSpec(input.cortexContext) : null;
  const cortexSpec = !messenger && input.cortexContext ? cortexMcpSpawnSpec(input.cortexContext) : null;
  const nativeAutomationSpec = messenger ? null : nativeAutomationMcpSpawnSpec({
    provider: 'grok',
    cwd,
    slug: cwdToSlug(cwd),
    sessionId: resumeId || undefined,
    model: input.model,
    reasoning: input.reasoning,
  });

  // Interactive Cortex turns use Grok's persistent ACP transport. It exposes
  // native session/cancel + session/prompt, so steering never has to kill and
  // reopen a partially persisted headless session. Non-interactive callers keep
  // the simple prompt-file path below.
  if (input.control) {
    const result = await withTemporaryCortexMcps(spec, aiTraderSpec, w3iHedgeFundSpec, sweetWalletDashboardSpec, reportWebSpec, crmSpec, conciergeSpec, nativeAutomationSpec, cortexBuilderSpec, cortexContextSpec, cortexSpec, appMcpSpecs, () => runGrokAcpTurn({
      binPath: findGrokBin(),
      cwd,
      sessionId: resumeId || undefined,
      prompt: input.prompt,
      systemPrompt: input.systemPrompt,
      model: input.model,
      reasoning: input.reasoning,
      permissionMode: input.permissionMode,
      onDelta: input.onDelta,
      onEvent: input.onEvent,
      control: input.control,
      signal: input.signal,
    }));
    invalidateGrokCaches();
    const planReply = input.permissionMode === 'plan' ? readGrokPlan(cwd, result.sessionId) : '';
    return {
      slug: cwdToSlug(cwd),
      sessionId: result.sessionId,
      reply: planReply || result.reply,
      model: normalizeTurnModel(input.model),
    };
  }

  // `--single <prompt>` rejects a value that begins with `-` (Cortex runtime
  // memory starts with `---`). A prompt file is also safer for large browser
  // snapshots because it avoids the operating system's argv size limit.
  const promptFile = path.join(os.tmpdir(), `cortex-grok-prompt-${randomUUID()}.md`);
  // The CLI accepts `--permission-mode plan` for compatibility but its native
  // structured plan lifecycle is entered through `/plan`. Prefix the prompt so
  // Grok writes plan.md and enforces its plan-file-only edit gate.
  const prompt = input.permissionMode === 'plan' && !/^\s*\/plan(?:\s|$)/i.test(input.prompt)
    ? `/plan ${input.prompt}`
    : input.prompt;
  fs.writeFileSync(promptFile, prompt, { mode: 0o600 });
  const args = ['--prompt-file', promptFile, '--output-format', 'streaming-json'];
  // `--rules` appends to Grok's native system prompt without replacing its
  // built-in agent instructions. Keep dynamic browser/page data in promptFile.
  if (input.systemPrompt) args.push('--rules', input.systemPrompt);
  if (resumeId) args.push('--resume', resumeId);
  else args.push('--session-id', sessionId);
  if (input.model && input.model !== 'default') args.push('--model', input.model);
  if (input.reasoning && input.reasoning !== 'none') args.push('--reasoning-effort', input.reasoning);
  // Leaving Cortex plan mode must also clear a persisted Grok plan state on a
  // resumed session. In plan mode, omit always-approve: Grok auto-approves the
  // plan file itself while keeping other edits restricted.
  if (messenger) {
    const tools = messenger.scope === 'company'
      ? 'read_file,grep,list_dir,write,search_replace'
      : 'read_file,grep,list_dir';
    args.push(
      '--sandbox', 'strict',
      '--permission-mode', 'dontAsk',
      '--no-plan', '--always-approve', '--verbatim',
      '--no-memory', '--no-subagents', '--disable-web-search',
      '--tools', tools,
      '--disallowed-tools', 'run_terminal_cmd,task,get_task_output,wait_tasks,kill_task,web_search,web_fetch,CallMcpTool,GetMcpTools,FetchMcpResource,ListMcpResources,workflow',
      '--allow', 'Read(*)',
      ...(messenger.scope === 'company' ? ['--allow', 'Edit(*)'] : []),
      '--deny', `Read(${GROK_CLI_HOME}/**)`,
      '--deny', `Edit(${GROK_CLI_HOME}/**)`,
      ...((messenger.readDirs || []).flatMap((dir) => ['--add-dir', dir])),
    );
  } else if (input.permissionMode !== 'plan') args.push('--no-plan', '--always-approve');

  let result: Awaited<ReturnType<typeof spawnGrok>>;
  try {
    result = await withTemporaryCortexMcps(spec, aiTraderSpec, w3iHedgeFundSpec, sweetWalletDashboardSpec, reportWebSpec, crmSpec, conciergeSpec, nativeAutomationSpec, cortexBuilderSpec, cortexContextSpec, cortexSpec, appMcpSpecs, () =>
      spawnGrok(
        cliOptions.binPath || findGrokBin(),
        [...(cliOptions.binArgsPrefix || []), ...args],
        cwd,
        input,
      ),
    );
  } finally {
    try { fs.rmSync(promptFile, { force: true }); } catch { /* best-effort cleanup */ }
  }
  invalidateGrokCaches();
  const effectiveSessionId = result.sessionId || sessionId;
  if (messenger) await assertMessengerSandbox(cwd, effectiveSessionId);
  const planReply = input.permissionMode === 'plan' ? readGrokPlan(cwd, effectiveSessionId) : '';
  return {
    slug: cwdToSlug(cwd),
    sessionId: effectiveSessionId,
    reply: planReply || result.reply,
    model: normalizeTurnModel(input.model),
  };
}

function readGrokPlan(cwd: string, sessionId: string): string {
  const file = path.join(GROK_CLI_SESSIONS_DIR, encodeURIComponent(cwd), sessionId, 'plan.md');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

function spawnGrok(
  command: string,
  args: string[],
  cwd: string,
  input: RunTurnInput,
): Promise<{ reply: string; sessionId: string | null }> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const proc = spawn(command, args, {
      cwd,
      // Grok imports Claude/Cursor MCP configs by default. Disable those
      // compatibility sources for Cortex turns so the computer-control toggle
      // is authoritative; native Grok MCP entries (including our temporary
      // injected server when enabled) remain available.
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({
        ...process.env,
        GROK_DISABLE_AUTOUPDATER: '1',
        GROK_CLAUDE_MCPS_ENABLED: 'false',
        GROK_CURSOR_MCPS_ENABLED: 'false',
        ...(input.messengerPolicy ? {
          GROK_MEMORY: '0',
          GROK_SUBAGENTS: '0',
          GROK_CURSOR_SKILLS_ENABLED: 'false',
          GROK_CLAUDE_SKILLS_ENABLED: 'false',
          GROK_CURSOR_RULES_ENABLED: 'false',
          GROK_CLAUDE_RULES_ENABLED: 'false',
          GROK_CURSOR_AGENTS_ENABLED: 'false',
          GROK_CLAUDE_AGENTS_ENABLED: 'false',
        } : {}),
        NO_COLOR: '1',
        CORTEX_BROWSER_CAPABILITY_SECRET: undefined,
      })),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWin,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let lineBuffer = '';
    let reply = '';
    let sessionId: string | null = null;
    let streamedError = '';
    let sawMessage = false;
    // Grok's `thought` records are token deltas (often one word or punctuation
    // mark each), not complete reasoning blocks. Buffer them until the next
    // text/tool boundary so the UI receives one coherent disclosure.
    let pendingThinking = '';
    let interrupted = false;
    let killTimer: NodeJS.Timeout | undefined;

    const emitEvent = (event: TurnStreamEvent) => input.onEvent?.(event);
    const flushThinking = () => {
      if (!pendingThinking) return;
      emitEvent({ type: 'thinking', text: pendingThinking });
      pendingThinking = '';
    };
    const emitText = (text: string) => {
      if (!text) return;
      flushThinking();
      if (!sawMessage) {
        input.onEvent?.({ type: 'message' });
        sawMessage = true;
      }
      reply += text;
      input.onDelta?.(text);
    };
    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      const type = typeof event?.type === 'string' ? event.type : '';
      if (type === 'text') {
        emitText(typeof event.data === 'string' ? event.data : typeof event.text === 'string' ? event.text : '');
        return;
      }
      if (type === 'thought' || type === 'thinking') {
        const text = typeof event.data === 'string' ? event.data : typeof event.text === 'string' ? event.text : '';
        if (text) pendingThinking += text;
        return;
      }
      if (type === 'end' || type === 'result') {
        flushThinking();
        if (typeof event.sessionId === 'string') sessionId = event.sessionId;
        else if (typeof event.session_id === 'string') sessionId = event.session_id;
        return;
      }
      if (type === 'error') {
        streamedError = typeof event.message === 'string' ? event.message : JSON.stringify(event);
        return;
      }
      if (type === 'tool' || type === 'tool_call' || type === 'tool_use') {
        const name = event.name || event.tool_name || event.tool?.name;
        if (typeof name === 'string' && name) {
          flushThinking();
          emitEvent({ type: 'tool', name, input: event.input ?? event.arguments ?? event.tool?.input });
        }
        return;
      }
      // Tolerate Claude-compatible content events in case Grok expands the
      // streaming schema without breaking older integrations.
      if (type === 'content_block_start' && event.content_block?.type === 'tool_use') {
        flushThinking();
        emitEvent({ type: 'tool', name: event.content_block.name || 'tool', input: event.content_block.input });
      } else if (type === 'content_block_delta') {
        if (typeof event.delta?.text === 'string') emitText(event.delta.text);
        if (typeof event.delta?.thinking === 'string') pendingThinking += event.delta.thinking;
      }
    };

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
      lineBuffer += text;
      let newline: number;
      while ((newline = lineBuffer.indexOf('\n')) !== -1) {
        handleLine(lineBuffer.slice(0, newline));
        lineBuffer = lineBuffer.slice(newline + 1);
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });

    const cleanup = () => {
      if (killTimer) clearTimeout(killTimer);
      input.signal?.removeEventListener('abort', onAbort);
    };
    proc.on('close', (code: number | null) => {
      if (lineBuffer) handleLine(lineBuffer);
      cleanup();
      if (interrupted) { reject(interruptErrorFromSignal(input.signal)); return; }
      if (input.messengerPolicy && /sandbox could not be applied/i.test(stderr)) {
        reject(Object.assign(new Error('Grok messenger sandbox was not enforced.'), { code: 'messenger_isolation_unavailable', status: 503 }));
        return;
      }
      if (code !== 0 || streamedError) {
        const message = streamedError || stderr.replace(ANSI_RE, '').trim() || stdout.trim() || `grok exited with code ${code}`;
        reject(Object.assign(new Error(message), { status: 500 }));
        return;
      }
      flushThinking();
      resolve({ reply: reply.trim(), sessionId });
    });
    proc.on('error', (error: Error) => {
      cleanup();
      reject(interrupted ? interruptErrorFromSignal(input.signal) : Object.assign(error, { status: 500 }));
    });
  });
}

async function assertMessengerSandbox(cwd: string, sessionId: string): Promise<void> {
  const summary = path.join(GROK_CLI_SESSIONS_DIR, encodeURIComponent(cwd), sessionId, 'summary.json');
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const value = JSON.parse(fs.readFileSync(summary, 'utf8'));
      if (value?.sandbox_profile === 'strict') return;
      throw Object.assign(new Error('Grok messenger session did not retain the strict sandbox.'), {
        code: 'messenger_isolation_unavailable', status: 503,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw Object.assign(new Error('Grok messenger sandbox receipt was not written.'), {
    code: 'messenger_isolation_unavailable', status: 503,
  });
}

async function withTemporaryCortexMcps<T>(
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
  const previousQueue = mcpConfigHost.__cortexGrokMcpConfigQueue ?? Promise.resolve();
  let release!: () => void;
  mcpConfigHost.__cortexGrokMcpConfigQueue = new Promise<void>((resolve) => { release = resolve; });
  await previousQueue;
  let previous: PreviousConfigFile | null = null;
  try {
    previous = readConfigFile();
    writeConfigFile(mergeCortexMcps(previous.text, computerControl, aiTrader, w3iHedgeFund, sweetWalletDashboard, reportWeb, crm, concierge, nativeAutomation, cortexBuilder, cortexContext, cortex, appMcps));
    return await run();
  } finally {
    try {
      if (previous) restoreConfigFile(previous);
    } finally {
      release();
    }
  }
}

interface PreviousConfigFile {
  existed: boolean;
  text: string;
  /** Exact prior bytes; `text` is only the temporary merge input. */
  bytes: Buffer | null;
  mode: number | null;
}

function readConfigFile(): PreviousConfigFile {
  try {
    // Do not place a bearer into a path that resolves through a user-controlled
    // symlink or special file. Treat only a normal pre-existing config as
    // restorable state.
    const stat = fs.lstatSync(GROK_CLI_CONFIG_FILE);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error('Refusing to temporarily modify a non-regular Grok MCP config file.');
    }
    const bytes = fs.readFileSync(GROK_CLI_CONFIG_FILE);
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

function writeConfigFile(data: string | Buffer, finalMode = PRIVATE_MCP_CONFIG_MODE): void {
  fs.mkdirSync(path.dirname(GROK_CLI_CONFIG_FILE), { recursive: true, mode: 0o700 });
  // Open the final component without following a replacement symlink. The
  // preflight lstat above documents intent, but it alone would leave a
  // check-then-write race between an existing config and a bearer write.
  const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
  const fd = fs.openSync(
    GROK_CLI_CONFIG_FILE,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | noFollow,
    PRIVATE_MCP_CONFIG_MODE,
  );
  try {
    if (!fs.fstatSync(fd).isFile()) {
      throw new Error('Refusing to temporarily modify a non-regular Grok MCP config file.');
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

function restoreConfigFile(previous: PreviousConfigFile): void {
  if (previous.existed && previous.bytes && previous.mode !== null) writeConfigFile(previous.bytes, previous.mode);
  else fs.rmSync(GROK_CLI_CONFIG_FILE, { force: true });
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
  let next = removeTomlTable(text, COMPUTER_CONTROL_TABLE);
  next = removeTomlTable(next, AI_TRADER_TABLE).trimEnd();
  next = removeTomlTable(next, W3I_HEDGE_FUND_TABLE).trimEnd();
  next = removeTomlTable(next, SWEET_WALLET_DASHBOARD_TABLE).trimEnd();
  next = removeTomlTable(next, REPORT_WEB_TABLE).trimEnd();
  next = removeTomlTable(next, CRM_TABLE).trimEnd();
  next = removeTomlTable(next, LOCAL_CONCIERGE_TABLE).trimEnd();
  next = removeTomlTable(next, NATIVE_AUTOMATION_TABLE).trimEnd();
  next = removeTomlTable(next, CORTEX_BUILDER_TABLE).trimEnd();
  next = removeTomlTable(next, CORTEX_CONTEXT_TABLE).trimEnd();
  next = removeTomlTable(next, CORTEX_TABLE).trimEnd();
  for (const spec of appMcps) next = removeTomlTable(next, `mcp_servers.${spec.name}`).trimEnd();
  const tables: string[] = [];
  if (computerControl) tables.push(tomlMcpTable(COMPUTER_CONTROL_TABLE, computerControl));
  if (aiTrader) tables.push(tomlMcpTable(AI_TRADER_TABLE, aiTrader));
  if (w3iHedgeFund) tables.push(tomlMcpTable(W3I_HEDGE_FUND_TABLE, w3iHedgeFund));
  if (sweetWalletDashboard) tables.push(tomlMcpTable(SWEET_WALLET_DASHBOARD_TABLE, sweetWalletDashboard));
  if (reportWeb) tables.push(tomlMcpTable(REPORT_WEB_TABLE, reportWeb));
  if (crm) tables.push(tomlMcpTable(CRM_TABLE, crm));
  if (concierge) tables.push(tomlMcpTable(LOCAL_CONCIERGE_TABLE, concierge));
  if (nativeAutomation) tables.push(tomlMcpTable(NATIVE_AUTOMATION_TABLE, nativeAutomation));
  if (cortexBuilder) tables.push(tomlMcpTable(CORTEX_BUILDER_TABLE, cortexBuilder));
  if (cortexContext) tables.push(tomlMcpTable(CORTEX_CONTEXT_TABLE, cortexContext));
  if (cortex) tables.push(tomlMcpTable(CORTEX_TABLE, cortex));
  for (const spec of appMcps) tables.push(tomlMcpTable(`mcp_servers.${spec.name}`, spec));
  return `${next}${next && tables.length ? '\n\n' : ''}${tables.join('\n\n')}\n`;
}

function tomlMcpTable(
  tableName: string,
  spec: ComputerControlSpawnSpec | AiTraderMcpSpawnSpec | W3iHedgeFundMcpSpawnSpec | SweetWalletDashboardMcpSpawnSpec | ReportWebMcpSpawnSpec | CrmMcpSpawnSpec | LocalConciergeMcpSpawnSpec | NativeAutomationMcpSpawnSpec | CortexBuilderMcpSpawnSpec | CortexContextMcpSpawnSpec | CortexMcpSpawnSpec | AppMcpSpec,
): string {
  const args = 'args' in spec && Array.isArray(spec.args) ? spec.args : [spec.serverPath];
  const env = Object.entries(spec.env)
    .map(([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)}`)
    .join(', ');
  return [
    `[${tableName}]`,
    `command = ${JSON.stringify(spec.nodeBin)}`,
    `args = [${args.map((value) => JSON.stringify(value)).join(', ')}]`,
    `env = { ${env} }`,
    'enabled = true',
  ].join('\n');
}

function removeTomlTable(text: string, tableName: string): string {
  let skipping = false;
  const kept: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^\s*\[([^\]]+)]\s*(?:#.*)?$/)?.[1]?.trim();
    if (header) skipping = header === tableName || header.startsWith(`${tableName}.`);
    if (!skipping) kept.push(line);
  }
  return kept.join('\n');
}

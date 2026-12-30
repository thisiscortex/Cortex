import { handleMessengerSendResult, requestMessengerSend, type MessengerSendResult } from './messengers/send-rpc';
import { publishReflexEndpoint, reflexEndpointFile } from './reflex-workspace/trigger';
import { spawn, type ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { resolveMessengerRuntime, reapMessengerOrphan } from './messengers/runtime';
import { handleMessengerSessionMessage } from './messengers/session-map';
import { handleMessengerCodexRelease } from './messengers/codex-release';
import { ensureAutoReplyDefaultProvider } from './messengers/auto-reply-default';
import { whatsappProviderBroker } from './messengers/provider-broker';
import { ACCOUNTANT_SKILL_FILE, findNodeBin, STATE_DIR } from './paths';
import {
  LEGACY_WHATSAPP_ACCOUNT_ID,
  clearWhatsAppLinkedNumber,
  getWhatsAppAccount,
  listWhatsAppAccounts,
  readWhatsAppAccountSettings,
  removeWhatsAppAccountRecord,
  setWhatsAppAccountantRole,
  updateWhatsAppLinkedNumber,
  whatsappAccountPaths,
  type WhatsAppAccount,
} from './messengers/whatsapp-accounts';
import {
  clearSidecarPidFile,
  drainDetachedProcessGroup,
  registerParentExitCleanup,
  terminateDetachedProcessGroup,
  writeSidecarPidFile,
} from './sidecar-process';

const PROJECT_DIR = STATE_DIR;

type PendingGroupRefresh = {
  child: ChildProcess;
  resolve: (result: BotGroupRefreshResult) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

type PendingLogout = {
  child: ChildProcess;
  requestId: string;
  settle: (result: { ok: boolean; error?: string }) => void;
};

declare global {
  // eslint-disable-next-line no-var
  var __botProcesses: Map<string, ChildProcess> | undefined;
  // eslint-disable-next-line no-var
  var __botStoppingProcesses: Map<string, ChildProcess> | undefined;
  // eslint-disable-next-line no-var
  var __botGroupRefreshes: Map<string, PendingGroupRefresh> | undefined;
  // eslint-disable-next-line no-var
  var __botReapedAccounts: Set<string> | undefined;
  // eslint-disable-next-line no-var
  var __botLogouts: Map<string, PendingLogout> | undefined;
  // eslint-disable-next-line no-var
  var __botCrashMessages: Map<string, string> | undefined;
  // eslint-disable-next-line no-var
  var __botStartupErrors: Map<string, string> | undefined;
  // eslint-disable-next-line no-var
  var __botActiveContacts: Map<string, Set<string>> | undefined;
  // eslint-disable-next-line no-var
  var __botAccountantEnabledAccounts: Set<string> | undefined;
  var __botAccountantTurnRegistration: WeakSet<ChildProcess> | undefined;
}
const processes = () => global.__botProcesses ||= new Map();
const stoppingProcesses = () => global.__botStoppingProcesses ||= new Map();
const groupRefreshes = () => global.__botGroupRefreshes ||= new Map();
const logoutRequests = () => global.__botLogouts ||= new Map();
const crashMessages = () => global.__botCrashMessages ||= new Map();
const startupErrors = () => global.__botStartupErrors ||= new Map();
const activeContacts = () => global.__botActiveContacts ||= new Map();
const accountantEnabledAccounts = () => global.__botAccountantEnabledAccounts ||= new Set();
const accountantTurnRegistration = () => global.__botAccountantTurnRegistration ||= new WeakSet<ChildProcess>();

function getProc(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): ChildProcess | undefined {
  return processes().get(accountId);
}
function setProc(accountId: string, process: ChildProcess | undefined): void {
  if (process) processes().set(accountId, process);
  else processes().delete(accountId);
}
function isStopping(accountId: string, process = getProc(accountId)): boolean {
  return !!process && stoppingProcesses().get(accountId) === process;
}

function reapOnce(): void {
  const reaped = global.__botReapedAccounts ||= new Set();
  for (const account of listWhatsAppAccounts()) {
    if (reaped.has(account.id)) continue;
    const owned = getProc(account.id);
    if (owned && owned.exitCode === null) {
      reaped.add(account.id);
      continue;
    }
    reaped.add(account.id);
    reapMessengerOrphan('whatsapp-autoreply', account.id);
  }
}
reapOnce();

export type BotState = 'stopped' | 'stopping' | 'loading' | 'qr' | 'authenticated' | 'syncing' | 'ready' | 'disconnected' | 'auth_failure';

export interface BotStatus {
  running: boolean;
  state: BotState;
  accountantEnabled?: boolean;
  pid?: number;
  error?: string;
  notice?: string;
  percent?: number;
}

export interface WhatsAppAccountStatus extends WhatsAppAccount, BotStatus {
  linked: boolean;
  autoReply: boolean;
}

export type BotGroupRefreshResult = { groupCount: number };

export class BotGroupRefreshError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'BotGroupRefreshError';
  }
}

const WHATSAPP_SIGNED_OUT_MESSAGE = 'WhatsApp was signed out from your phone. Press Start to scan a new QR code.';
const BOT_STATES = new Set<BotState>(['stopped', 'stopping', 'loading', 'qr', 'authenticated', 'syncing', 'ready', 'disconnected', 'auth_failure']);

function readFileState(accountId: string): { state: BotState; notice?: string; percent?: number } {
  try {
    const raw = JSON.parse(fs.readFileSync(whatsappAccountPaths(accountId).stateFile, 'utf8'));
    const state = BOT_STATES.has(raw?.state) ? raw.state as BotState : 'loading';
    const notice = typeof raw.notice === 'string' && raw.notice.trim() ? raw.notice.trim().slice(0, 300) : undefined;
    const percent = state === 'syncing' && Number.isFinite(raw.percent)
      ? Math.max(0, Math.min(100, Math.round(raw.percent)))
      : undefined;
    return { state, ...(notice ? { notice } : {}), ...(percent !== undefined ? { percent } : {}) };
  } catch {
    return { state: 'loading' };
  }
}

function settleGroupRefresh(requestId: string, outcome: { result: BotGroupRefreshResult } | { error: Error }): void {
  const pending = groupRefreshes().get(requestId);
  if (!pending) return;
  groupRefreshes().delete(requestId);
  clearTimeout(pending.timeout);
  if ('result' in outcome) pending.resolve(outcome.result);
  else pending.reject(outcome.error);
}

function rejectGroupRefreshesForChild(child: ChildProcess, error: Error): void {
  for (const [requestId, pending] of groupRefreshes()) {
    if (pending.child === child) settleGroupRefresh(requestId, { error });
  }
}

function contactSet(accountId: string): Set<string> {
  let set = activeContacts().get(accountId);
  if (!set) {
    set = new Set();
    activeContacts().set(accountId, set);
  }
  return set;
}

function handleBotMessage(child: ChildProcess, accountId: string, message: unknown): void {
  if (!message || typeof message !== 'object') return;
  const data = message as Record<string, unknown>;
  if (data.accountId !== undefined && data.accountId !== accountId) return;
  if (whatsappProviderBroker.handle(child, accountId, message)) return;
  if (data.type === 'accountant-turn-registration-ready') {
    accountantTurnRegistration().add(child);
    return;
  }
  if (data.type === 'contact-turn-started' && typeof data.key === 'string') {
    contactSet(accountId).add(data.key);
    if (typeof data.requestId === 'string' && child.connected) {
      child.send({ type: 'contact-turn-registered', requestId: data.requestId }, () => {});
    }
    return;
  }
  if (data.type === 'contact-turn-ended' && typeof data.key === 'string') {
    contactSet(accountId).delete(data.key);
    return;
  }
  if (data.type === 'whatsapp-ready') {
    if (typeof data.linkedNumber === 'string' && /^[0-9]{5,20}$/.test(data.linkedNumber)) {
      try { updateWhatsAppLinkedNumber(accountId, data.linkedNumber); } catch { /* status remains usable */ }
    }
    if (accountId === LEGACY_WHATSAPP_ACCOUNT_ID) {
      void ensureAutoReplyDefaultProvider().catch((error) => {
        console.error('[whatsapp] Could not set the first-start auto-reply provider:', error);
      });
    }
    return;
  }
  if (data.type === 'startup-error' && typeof data.message === 'string' && data.message.trim()) {
    startupErrors().set(accountId, data.message.trim().slice(0, 300));
    return;
  }
  if (data.type === 'whatsapp-logout-result' && typeof data.requestId === 'string') {
    const pending = logoutRequests().get(accountId);
    if (pending && pending.child === child && pending.requestId === data.requestId) {
      pending.settle(data.ok === true
        ? { ok: true }
        : { ok: false, error: typeof data.error === 'string' && data.error.trim() ? data.error.trim().slice(0, 300) : 'WhatsApp could not log out.' });
    }
    return;
  }
  if (data.type !== 'accountant-groups-refreshed' || typeof data.requestId !== 'string') return;
  if (data.ok === true) {
    settleGroupRefresh(data.requestId, { result: { groupCount: Number.isInteger(data.groupCount) ? Number(data.groupCount) : 0 } });
  } else {
    settleGroupRefresh(data.requestId, {
      error: new BotGroupRefreshError(
        typeof data.error === 'string' && data.error.trim() ? data.error.trim() : 'WhatsApp could not read the current groups.',
        502,
      ),
    });
  }
}

export function getBotStatus(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): BotStatus {
  getWhatsAppAccount(accountId);
  const process = getProc(accountId);
  if (isStopping(accountId, process)) return { running: true, state: 'stopping', pid: process!.pid, accountantEnabled: accountantEnabledAccounts().has(accountId) };
  const running = !!process?.pid && process.exitCode === null;
  if (!running) {
    const error = crashMessages().get(accountId);
    return { running: false, state: 'stopped', accountantEnabled: false, ...(error ? { error } : {}) };
  }
  return { running: true, ...readFileState(accountId), pid: process!.pid, accountantEnabled: accountantEnabledAccounts().has(accountId) };
}

export function getAllBotStatuses(): WhatsAppAccountStatus[] {
  return listWhatsAppAccounts().map((account) => ({
    ...account,
    ...getBotStatus(account.id),
    linked: isWhatsAppLinked(account.id),
    autoReply: readWhatsAppAccountSettings(account.id).enabled,
  }));
}

export function isWhatsAppContactBusy(accountId: string, key: string): boolean {
  return activeContacts().get(accountId)?.has(key) === true;
}

export function canResetAccountantConversation(accountId: string): boolean {
  const child = getProc(accountId);
  return !child || (!isStopping(accountId, child)
    && (!accountantEnabledAccounts().has(accountId) || accountantTurnRegistration().has(child)));
}

export async function sendWhatsAppMessage(digits: string, text: string, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): Promise<MessengerSendResult> {
  const process = getProc(accountId);
  const status = getBotStatus(accountId);
  if (!process || !status.running || status.state !== 'ready') {
    return { ok: false, code: 'not_connected', error: status.running ? `WhatsApp is not connected yet (state: ${status.state}).` : 'WhatsApp is not running. Start it first.' };
  }
  return requestMessengerSend(process, 'WhatsApp', { kind: 'phone', value: digits }, text);
}

/** Where the bot finds the Reflex gate; written here so it is current even before the sidebar loads. */
function publishedReflexEndpoint(): string {
  try {
    publishReflexEndpoint(cortexAppUrl());
  } catch (error) {
    console.error('[reflex] Could not publish the trigger address:', error instanceof Error ? error.message : error);
  }
  return reflexEndpointFile();
}

export function startBot(options: { accountantEnabled?: boolean; accountId?: string } = {}): { ok: boolean; error?: string } {
  const accountId = options.accountId ?? LEGACY_WHATSAPP_ACCOUNT_ID;
  const account = getWhatsAppAccount(accountId);
  // The entitlement says Accountant may run at all; the account role says
  // whether this number is one that runs it.
  const accountantEnabled = options.accountantEnabled === true && account.accountant;
  const process = getProc(accountId);
  if (isStopping(accountId, process)) return { ok: false, error: 'The messenger is still stopping. Please wait.' };
  if (process && process.exitCode === null) return { ok: false, error: 'Bot is already running' };
  let runtime: ReturnType<typeof resolveMessengerRuntime>;
  try { runtime = resolveMessengerRuntime('whatsapp-autoreply'); }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Repair the messenger package.' }; }
  if (reapMessengerOrphan('whatsapp-autoreply', accountId)) return { ok: false, error: 'The previous messenger is stopping. Try again shortly.' };

  const paths = whatsappAccountPaths(accountId);
  (global.__botReapedAccounts ||= new Set()).add(accountId);
  fs.mkdirSync(paths.authDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(paths.runDir, 'contacts'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(paths.runDir, 'knowledge'), { recursive: true, mode: 0o700 });
  crashMessages().delete(accountId);
  startupErrors().delete(accountId);
  contactSet(accountId).clear();
  for (const file of [paths.stateFile, paths.qrFile]) { try { fs.unlinkSync(file); } catch { /* absent */ } }
  let logFd: number | undefined;
  try { logFd = fs.openSync(paths.stdoutLogFile, 'w'); } catch { logFd = undefined; }

  const child = spawn(findNodeBin(), [runtime.script], {
    cwd: PROJECT_DIR,
    stdio: ['ignore', logFd ?? 'inherit', logFd ?? 'inherit', 'ipc'],
    detached: true,
    env: {
      ...runtime.env,
      CORTEX_APP_URL: cortexAppUrl(),
      CORTEX_REFLEX_ENDPOINT_FILE: publishedReflexEndpoint(),
      CORTEX_WHATSAPP_ACCOUNT_ID: accountId,
      CORTEX_WHATSAPP_ACCOUNT_ROOT: paths.accountRoot,
      CORTEX_WHATSAPP_AUTH_DIR: paths.authDir,
      CORTEX_WHATSAPP_RUN_DIR: paths.runDir,
      CORTEX_WHATSAPP_SETTINGS_FILE: paths.settingsFile,
      CORTEX_WHATSAPP_SESSIONS_FILE: paths.sessionsFile,
      CORTEX_WHATSAPP_STATE_FILE: paths.stateFile,
      CORTEX_WHATSAPP_QR_FILE: paths.qrFile,
      CORTEX_WHATSAPP_EVENT_LOG_FILE: paths.eventLogFile,
      CORTEX_WHATSAPP_OUTBOUND_ROOT: paths.outboundRoot,
      CORTEX_ACCOUNTANT_SKILL_FILE: ACCOUNTANT_SKILL_FILE,
      // Always set, so a host environment value cannot turn the role back on.
      CORTEX_ACCOUNTANT_ENABLED: accountantEnabled ? '1' : '0',
    },
  });

  if (accountantEnabled) accountantEnabledAccounts().add(accountId);
  else accountantEnabledAccounts().delete(accountId);

  writeSidecarPidFile(paths.pidFile, child, runtime.script);
  const unregisterParentExit = registerParentExitCleanup(child);
  let signedOutFromPhone = false;
  child.on('message', (message) => {
    if (message && typeof message === 'object' && (message as { type?: unknown }).type === 'whatsapp-signed-out') signedOutFromPhone = true;
  });
  child.on('message', (message) => handleBotMessage(child, accountId, message));
  child.on('message', (message) => { handleMessengerSendResult(child, message); });
  child.on('message', (message) => handleMessengerSessionMessage(child, 'whatsapp', message, accountId));
  child.on('message', (message) => { void handleMessengerCodexRelease(child, message); });
  child.once('close', async () => {
    whatsappProviderBroker.abort(child, 'worker_stopped');
    accountantEnabledAccounts().delete(accountId);
    if (signedOutFromPhone) crashMessages().set(accountId, WHATSAPP_SIGNED_OUT_MESSAGE);
    else if (stoppingProcesses().get(accountId) !== child) {
      crashMessages().set(accountId, startupErrors().get(accountId) || 'WhatsApp stopped unexpectedly. Open its settings to see the log.');
    }
    stoppingProcesses().set(accountId, child);
    try { await drainDetachedProcessGroup(child); }
    catch { console.error(`[sidecar] WhatsApp descendants for ${accountId} are still stopping; ownership retained.`); return; }
    rejectGroupRefreshesForChild(child, new BotGroupRefreshError('WhatsApp stopped before it could read the groups.', 503));
    terminateDetachedProcessGroup(child);
    if (signedOutFromPhone) {
      try { clearWhatsAppSession(accountId); }
      catch (error) { console.error('[whatsapp] Could not clear the signed-out session:', error instanceof Error ? error.message : error); }
    }
    unregisterParentExit();
    clearSidecarPidFile(paths.pidFile);
    contactSet(accountId).clear();
    if (stoppingProcesses().get(accountId) === child) stoppingProcesses().delete(accountId);
    if (getProc(accountId) === child) setProc(accountId, undefined);
    if (logFd !== undefined) { try { fs.closeSync(logFd); } catch { /* already closed */ } }
  });
  child.on('error', () => { /* close owns cleanup */ });
  setProc(accountId, child);
  return { ok: true };
}

function cortexAppUrl(): string {
  if (process.env.CORTEX_APP_URL) return process.env.CORTEX_APP_URL.replace(/\/$/, '');
  return `http://127.0.0.1:${process.env.PORT || '3000'}`;
}

export function stopBot(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): { ok: boolean; error?: string } {
  getWhatsAppAccount(accountId);
  const process = getProc(accountId);
  if (isStopping(accountId, process)) return { ok: true };
  if (!process || process.exitCode !== null) {
    setProc(accountId, undefined);
    return { ok: false, error: 'Bot is not running' };
  }
  rejectGroupRefreshesForChild(process, new BotGroupRefreshError('WhatsApp was stopped before it could read the groups.', 503));
  whatsappProviderBroker.abort(process, 'worker_stopped');
  stoppingProcesses().set(accountId, process);
  const signal = () => { if (process.exitCode === null) process.kill('SIGTERM'); };
  try {
    if (process.connected && typeof process.send === 'function') {
      process.send({ type: 'cortex-stop' }, (error) => { if (error) signal(); });
      const fallback = setTimeout(signal, 1_000);
      fallback.unref();
    } else signal();
  } catch { signal(); }
  return { ok: true };
}

export function stopAllBots(): void {
  for (const account of listWhatsAppAccounts()) if (getBotStatus(account.id).running) stopBot(account.id);
}

export async function refreshBotGroups(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): Promise<BotGroupRefreshResult> {
  getWhatsAppAccount(accountId);
  if (!getWhatsAppAccount(accountId).accountant) {
    throw new BotGroupRefreshError('This WhatsApp account is not used for Accountant. Turn that on for it first.', 409);
  }
  const process = getProc(accountId);
  const status = getBotStatus(accountId);
  if (!process || !status.running) throw new BotGroupRefreshError('Start WhatsApp before fetching groups.', 409);
  if (status.state !== 'ready') throw new BotGroupRefreshError('Wait for WhatsApp to finish connecting before fetching groups.', 409);
  if (!process.connected || typeof process.send !== 'function') throw new BotGroupRefreshError('Restart WhatsApp to enable group discovery.', 409);
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => settleGroupRefresh(requestId, { error: new BotGroupRefreshError('WhatsApp took too long to return the group list. Try again.', 504) }), 15_000);
    timeout.unref();
    groupRefreshes().set(requestId, { child: process, resolve, reject, timeout });
    try {
      process.send({ type: 'accountant-refresh-groups', requestId }, (error) => {
        if (error) settleGroupRefresh(requestId, { error: new BotGroupRefreshError('Could not request the WhatsApp group list. Try restarting WhatsApp.', 503) });
      });
    } catch {
      settleGroupRefresh(requestId, { error: new BotGroupRefreshError('Could not request the WhatsApp group list. Try restarting WhatsApp.', 503) });
    }
  });
}

export function getBotLogs(maxBytes = 64 * 1024, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): string {
  const file = whatsappAccountPaths(accountId).stdoutLogFile;
  try {
    const { size } = fs.statSync(file);
    const start = Math.max(0, size - maxBytes);
    const fd = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      return buffer.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return ''; }
}

export function getQrCode(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): string | null {
  try {
    const qr = fs.readFileSync(whatsappAccountPaths(accountId).qrFile, 'utf8').trim();
    return qr || null;
  } catch { return null; }
}

const LINKED_PROFILE_MIN_BYTES = 2 * 1024 * 1024;

function directoryBytes(dir: string, limit: number): number {
  let total = 0;
  const stack = [dir];
  while (stack.length && total < limit) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else { try { total += fs.statSync(full).size; } catch { /* vanished */ } }
    }
  }
  return total;
}

export function isWhatsAppLinked(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): boolean {
  const authDir = whatsappAccountPaths(accountId).authDir;
  if (fs.existsSync(path.join(authDir, '.account-linked'))) return true;
  return directoryBytes(path.join(authDir, 'session', 'Default', 'IndexedDB'), LINKED_PROFILE_MIN_BYTES) >= LINKED_PROFILE_MIN_BYTES;
}

export function clearWhatsAppSession(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): void {
  const process = getProc(accountId);
  if (process && process.exitCode === null) throw new Error('Stop WhatsApp before clearing its session.');
  const paths = whatsappAccountPaths(accountId);
  const authDir = paths.authDir;
  const safe = accountId === LEGACY_WHATSAPP_ACCOUNT_ID
    ? path.dirname(authDir) === path.resolve(STATE_DIR) && path.basename(authDir) === '.wwebjs_auth'
    : path.dirname(authDir) === paths.accountRoot && path.basename(authDir) === 'auth';
  if (!safe) throw new Error('Refusing to remove an unexpected path.');
  fs.rmSync(authDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try { clearWhatsAppLinkedNumber(accountId); } catch { /* registry remains recoverable */ }
  for (const file of [paths.stateFile, paths.qrFile]) { try { fs.unlinkSync(file); } catch { /* absent */ } }
  try { fs.appendFileSync(paths.eventLogFile, `${JSON.stringify({ ts: new Date().toISOString(), event: 'account_reset', accountId })}\n`); } catch { /* best effort */ }
}

function requestWorkerLogout(accountId: string, process: ChildProcess): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const requestId = randomUUID();
    let settled = false;
    const settle = (result: { ok: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (logoutRequests().get(accountId)?.requestId === requestId) logoutRequests().delete(accountId);
      if (result.ok) stoppingProcesses().set(accountId, process);
      resolve(result);
    };
    const timer = setTimeout(() => settle({ ok: false, error: 'WhatsApp did not answer the logout request in time.' }), 25_000);
    logoutRequests().set(accountId, { child: process, requestId, settle });
    try {
      process.send({ type: 'cortex-logout', requestId }, (error) => {
        if (error) settle({ ok: false, error: 'Could not reach the WhatsApp worker.' });
      });
    } catch { settle({ ok: false, error: 'Could not reach the WhatsApp worker.' }); }
  });
}

async function waitForBotGone(accountId: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const process = getProc(accountId);
    if (!process || (process.exitCode !== null && !isStopping(accountId, process))) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return !getProc(accountId);
}

/**
 * The worker reads the role only at start, so a running account is restarted.
 * Its linked session lives in the auth directory and is reused.
 */
export async function setAccountantRole(
  accountId: string,
  accountant: boolean,
  entitled: boolean,
): Promise<{ ok: boolean; restarted: boolean; error?: string }> {
  const account = getWhatsAppAccount(accountId);
  const child = getProc(accountId);
  const live = !!child && child.exitCode === null && !isStopping(accountId, child);
  const restart = live && accountantEnabledAccounts().has(accountId) !== (accountant && entitled);
  if (restart && contactSet(accountId).size) {
    return { ok: false, restarted: false, error: 'A reply is in progress on this account. Try again in a moment.' };
  }
  if (account.accountant !== accountant) setWhatsAppAccountantRole(accountId, accountant);
  if (!restart) return { ok: true, restarted: false };
  stopBot(accountId);
  if (!(await waitForBotGone(accountId, 20_000))) {
    return { ok: false, restarted: false, error: 'Saved, but WhatsApp is still stopping. Start it again to apply.' };
  }
  const started = startBot({ accountId, accountantEnabled: entitled });
  return started.ok ? { ok: true, restarted: true } : { ok: false, restarted: false, error: started.error };
}

export interface BotLogoutResult {
  ok: boolean;
  unlinkedFromPhone: boolean;
  error?: string;
  note?: string;
}

export async function logoutBot(accountId = LEGACY_WHATSAPP_ACCOUNT_ID): Promise<BotLogoutResult> {
  getWhatsAppAccount(accountId);
  const process = getProc(accountId);
  let unlinkedFromPhone = false;
  let note: string | undefined;
  if (process && process.exitCode === null && !isStopping(accountId, process)) {
    if (getBotStatus(accountId).state === 'ready' && process.connected) {
      const result = await requestWorkerLogout(accountId, process);
      unlinkedFromPhone = result.ok;
      if (!result.ok) note = result.error;
    }
    if (process.exitCode === null && !isStopping(accountId, process)) stopBot(accountId);
  }
  if (!(await waitForBotGone(accountId, 20_000))) return { ok: false, unlinkedFromPhone, error: 'WhatsApp is still stopping. Try logging out again in a moment.' };
  if (reapMessengerOrphan('whatsapp-autoreply', accountId)) await new Promise((resolve) => setTimeout(resolve, 3_000));
  try { clearWhatsAppSession(accountId); }
  catch (error) { return { ok: false, unlinkedFromPhone, error: error instanceof Error ? error.message : 'Could not clear the WhatsApp session.' }; }
  if (!unlinkedFromPhone) note = `${note ? `${note} ` : ''}This computer is logged out, but the phone may still list it: open WhatsApp → Linked devices and remove it.`;
  return { ok: true, unlinkedFromPhone, ...(note ? { note } : {}) };
}

export async function removeWhatsAppAccount(accountId: string): Promise<BotLogoutResult> {
  if (accountId === LEGACY_WHATSAPP_ACCOUNT_ID) return { ok: false, unlinkedFromPhone: false, error: 'The Personal WhatsApp account cannot be removed.' };
  const result = await logoutBot(accountId);
  if (!result.ok) return result;
  try { removeWhatsAppAccountRecord(accountId); }
  catch (error) { return { ok: false, unlinkedFromPhone: result.unlinkedFromPhone, error: error instanceof Error ? error.message : 'Could not remove the WhatsApp account.' }; }
  return result;
}

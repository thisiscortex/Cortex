/**
 * Renews an expiring Claude subscription login in one process that is never
 * stopped, before Cortex starts Claude CLI work it may stop.
 *
 * A Claude CLI refreshes an expired access token in its first second. The
 * refresh token is single-use: once the request reaches the server it is
 * rotated, and a CLI that is stopped (SIGTERM or SIGKILL) or whose reply takes
 * longer than its own 30 s timeout loses the new grant. The next CLI then sends
 * the rotated token, is rejected, and clears the login. Cortex stops CLIs on
 * timeouts, Stop and quit, so it lets this dedicated CLI renew the login first;
 * the CLIs it starts afterwards find a valid token and never refresh at start.
 */
import { spawn } from 'node:child_process';
import {
  claudeAuthDebugExcerpt, claudeAuthDebugFile, explainRejectedRefresh, claudeProcessSnapshot, describeClaudeLoginStores, describeCredential, logClaudeAuthEvent,
  readClaudeCredentialShape, startClaudeAuthWatcher,
} from './claude-auth-diagnostics';
import { readClaudeOAuthCredential } from './claude-oauth';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin } from './paths';
import { activeProviderApiKey } from './provider-auth';

/**
 * Renew when less than this much validity remains. The CLI itself renews at
 * start once 5 minutes or less remain (measured with CLI 2.1.295); a slightly
 * larger margin keeps a CLI started near that edge from renewing on its own.
 */
export const CLAUDE_LOGIN_REFRESH_MARGIN_MS = 6 * 60 * 1000;
/** How long callers wait for the renewing CLI. Waiting ends; the CLI is never stopped. */
const REFRESH_WAIT_MS = 45_000;
// `/config` is a local command: it renews the login like any CLI start but
// makes no model request.
const REFRESH_ARGS = ['--print', '--no-session-persistence', '/config'];

const state = globalThis as typeof globalThis & {
  __cortexClaudeLoginRefresh?: Promise<void>;
  /** A login seen valid until this time (minus the margin) needs no new read. */
  __cortexClaudeLoginFreshUntil?: number;
};

export interface ClaudeLoginRefreshDependencies {
  readExpiresAt: () => Promise<number | null>;
  renew: () => Promise<void>;
  now: () => number;
}

async function storedLoginExpiresAt(): Promise<number | null> {
  try {
    const credential = await readClaudeOAuthCredential();
    // An environment token is renewed by whoever configured it, not by a CLI.
    return credential.source === 'stored' ? credential.expiresAt : null;
  } catch {
    // API keys, gateways, missing or unreadable logins: nothing to renew here.
    return null;
  }
}

export async function renewClaudeLoginWithDetachedCli(options: {
  binPath?: string;
  binArgsPrefix?: readonly string[];
  unref?: boolean;
} = {}): Promise<void> {
  const before = await readClaudeCredentialShape();
  // Kept only in memory, to ask the server why it rejected it if the CLI clears the login.
  const sent = await readClaudeOAuthCredential().then((credential) => credential.source === 'stored' ? credential.refreshToken : null, () => null);
  const debugFile = claudeAuthDebugFile('renew');
  const started = Date.now();
  const bin = options.binPath ?? findClaudeBin();
  const outcome = await new Promise<Record<string, unknown>>((resolve) => {
    let child;
    try {
      // Detached and unreferenced so neither a Cortex timeout nor the server
      // exiting can stop it mid-refresh.
      child = spawn(bin, [...(options.binArgsPrefix ?? []), ...REFRESH_ARGS, ...(debugFile ? ['--debug-file', debugFile] : [])], {
        detached: process.platform !== 'win32',
        stdio: 'ignore',
        windowsHide: true,
        env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
      });
    } catch (error) {
      resolve({ spawnError: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (options.unref !== false) child.unref();
    logClaudeAuthEvent('renewing expiring Claude login', { pid: child.pid, bin, debugFile, before: describeCredential(before) });
    const wait = setTimeout(() => resolve({ pid: child.pid, stillRunningAfterMs: REFRESH_WAIT_MS }), REFRESH_WAIT_MS);
    wait.unref?.();
    child.once('exit', (code, signal) => { clearTimeout(wait); resolve({ pid: child.pid, code, signal }); });
    child.once('error', (error) => { clearTimeout(wait); resolve({ pid: child.pid, error: error.message }); });
  });
  const after = await readClaudeCredentialShape();
  const renewed = after.state === 'present' && after.refresh !== before.refresh;
  const serverReply = after.state === 'cleared' ? await explainRejectedRefresh(sent) : null;
  logClaudeAuthEvent(renewed ? 'Claude login renewed' : `Claude login NOT renewed (${after.state})`,
    { ...outcome, ms: Date.now() - started, after: describeCredential(after), stores: await describeClaudeLoginStores(), ...(serverReply ? { serverReply } : {}) },
    renewed ? [] : [...await claudeProcessSnapshot(), ...claudeAuthDebugExcerpt(debugFile)]);
}

const defaultDependencies: ClaudeLoginRefreshDependencies = {
  readExpiresAt: storedLoginExpiresAt,
  renew: renewClaudeLoginWithDetachedCli,
  now: Date.now,
};

/**
 * Resolves once the stored Claude login has at least the refresh margin left,
 * or once a renewal attempt finished. Concurrent callers share one renewal.
 * Never rejects: a login that cannot be renewed is reported by the CLI work.
 */
export function ensureClaudeLoginFresh(dependencies: ClaudeLoginRefreshDependencies = defaultDependencies): Promise<void> {
  // apiKeyHelper outranks the stored subscription login. Do not inspect or
  // rotate an OAuth grant that the current Cortex provider mode will not use.
  if (dependencies === defaultDependencies && activeProviderApiKey('claude')) return Promise.resolve();
  if (dependencies === defaultDependencies) startClaudeAuthWatcher();
  if (state.__cortexClaudeLoginRefresh) return state.__cortexClaudeLoginRefresh;
  if ((state.__cortexClaudeLoginFreshUntil ?? 0) > dependencies.now()) return Promise.resolve();
  const pending = (async () => {
    const fresh = (expiresAt: number | null) => expiresAt !== null
      && expiresAt - dependencies.now() > CLAUDE_LOGIN_REFRESH_MARGIN_MS;
    let expiresAt = await dependencies.readExpiresAt();
    if (expiresAt === null) {
      // No renewable stored login; look again shortly in case the user signs in.
      state.__cortexClaudeLoginFreshUntil = dependencies.now() + 60_000;
      return;
    }
    if (!fresh(expiresAt)) {
      await dependencies.renew();
      expiresAt = await dependencies.readExpiresAt();
    }
    // A CLI that saw no need to renew (or failed) leaves the expiry short; do not
    // start another renewing CLI for every caller until a short back-off passes.
    state.__cortexClaudeLoginFreshUntil = fresh(expiresAt)
      ? expiresAt! - CLAUDE_LOGIN_REFRESH_MARGIN_MS
      : dependencies.now() + 60_000;
  })().catch(() => {}).finally(() => {
    if (state.__cortexClaudeLoginRefresh === pending) state.__cortexClaudeLoginRefresh = undefined;
  });
  state.__cortexClaudeLoginRefresh = pending;
  return pending;
}

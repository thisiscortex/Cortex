import { execFile, spawn } from 'child_process';
import os from 'os';
import { invalidateAgentModelCatalog } from './agent-models';
import { isolatedProviderEnv } from './ai-trader-inference/process';
import { inspectAgyModels, isAntigravityCliLoggedOut, isAntigravityCliMissing } from './antigravity-cli-auth';
import { invalidateClaudeCliAuthStatusCache, isClaudeCliLoginRequiredError } from './claude-cli-auth';
import { codexCliEnvironment, invalidateCodexCliAuthStatusCache, isCodexCliLoggedOutStatusText } from './codex-cli-auth';
import { retireAppServerPoolAfterSignOut } from './engines/codex-app-server';
import { inspectGrokModels, isGrokCliLoggedOut, isGrokCliMissing } from './grok-cli-auth';
import { invalidateKimiAuthStatusCache, kimiAuthStatus } from './kimi-cli-auth';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { closeMuseCodeHosts, findMuseCodeBin, museCodeStatus } from './meta-model-api/muse-code-host';
import {
  AGY_NO_AUTO_UPDATE_ENV,
  CLAUDE_NO_AUTO_UPDATE_ENV,
  findAgyBin,
  findClaudeBin,
  findCodexBin,
  findGrokBin,
  findKimiBin,
} from './paths';

/**
 * Sign-out for every provider whose subscription login Cortex starts. Each one
 * uses the provider's own logout with the same environment its login used, so
 * the provider removes its credential the way it stores it (Keychain,
 * auth.json, credentials dir). Antigravity has no logout subcommand; its ACP
 * server's `logout` method is the same action as `/logout` in its terminal UI.
 */
export const SIGN_OUT_PROVIDERS = ['claude', 'codex', 'antigravity', 'grok', 'kimi', 'meta'] as const;
export type SignOutProvider = typeof SIGN_OUT_PROVIDERS[number];

export const PROVIDER_SIGN_OUT_INTENT_HEADER = 'x-cortex-provider-signout';
export const PROVIDER_SIGN_OUT_INTENT_VALUE = '1';

export interface ProviderLoginState {
  provider: SignOutProvider;
  /** null when the probe could not decide; never treat that as signed out. */
  loggedIn: boolean | null;
  installed: boolean;
  error?: string;
}

const STATUS_TIMEOUT_MS = 15_000;
const LOGOUT_TIMEOUT_MS = 30_000;

interface RunResult { code: number | null; stdout: string; stderr: string; notInstalled: boolean }

function run(bin: string, args: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = execFile(bin, args, { encoding: 'utf8', timeout, windowsHide: true, env }, (error, stdout, stderr) => {
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : null) : 0,
        stdout: stdout || '',
        stderr: stderr || '',
        notInstalled: (error as NodeJS.ErrnoException | null)?.code === 'ENOENT',
      });
    });
    child.stdin?.end();
  });
}

function claudeEnv(): NodeJS.ProcessEnv {
  return scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV });
}

function kimiEnv(): NodeJS.ProcessEnv {
  return isolatedProviderEnv({ KIMI_CLI_NO_AUTO_UPDATE: '1', FORCE_COLOR: '0', NO_COLOR: '1' });
}

function grokEnv(): NodeJS.ProcessEnv {
  return isolatedProviderEnv({ GROK_DISABLE_AUTOUPDATER: '1', FORCE_COLOR: '0', NO_COLOR: '1' });
}

function agyEnv(): NodeJS.ProcessEnv {
  return isolatedProviderEnv(AGY_NO_AUTO_UPDATE_ENV);
}

/** Mirrors the Muse login: no Meta API key, so only the account login is in play. */
function museEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = scrubMetaApiSecrets(scrubLocalConciergeProviderEnvironment({ ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' }));
  delete env.CORTEX_META_PROXY_TOKEN;
  return env;
}

export function isSignOutProvider(value: unknown): value is SignOutProvider {
  return typeof value === 'string' && (SIGN_OUT_PROVIDERS as readonly string[]).includes(value);
}

const unknown = (provider: SignOutProvider, error: string): ProviderLoginState =>
  ({ provider, loggedIn: null, installed: true, error });

async function readClaude(): Promise<ProviderLoginState> {
  const provider = 'claude';
  const result = await run(findClaudeBin(), ['auth', 'status'], claudeEnv(), STATUS_TIMEOUT_MS);
  if (result.notInstalled) return { provider, loggedIn: false, installed: false };
  try {
    const data = JSON.parse(result.stdout) as { loggedIn?: unknown };
    if (typeof data.loggedIn === 'boolean') return { provider, loggedIn: data.loggedIn, installed: true };
  } catch { /* fall through to the text checks */ }
  const text = `${result.stdout}${result.stderr}`.trim();
  if (isClaudeCliLoginRequiredError(text)) return { provider, loggedIn: false, installed: true };
  return unknown(provider, text || 'Could not check Claude sign-in.');
}

async function readCodex(): Promise<ProviderLoginState> {
  const provider = 'codex';
  const result = await run(findCodexBin(), ['login', 'status'], codexCliEnvironment(), STATUS_TIMEOUT_MS);
  if (result.notInstalled) return { provider, loggedIn: false, installed: false };
  const text = `${result.stdout}${result.stderr}`.trim();
  if (isCodexCliLoggedOutStatusText(text)) return { provider, loggedIn: false, installed: true };
  if (result.code === 0 && /logged in/i.test(text)) return { provider, loggedIn: true, installed: true };
  return unknown(provider, text || 'Could not check Codex sign-in.');
}

async function readAntigravity(): Promise<ProviderLoginState> {
  const provider = 'antigravity';
  const { ok, output, kind } = await inspectAgyModels(true);
  if (ok && output.trim()) return { provider, loggedIn: true, installed: true };
  if (kind === 'missing' || isAntigravityCliMissing(output)) return { provider, loggedIn: false, installed: false };
  if (kind === 'signed_out' || isAntigravityCliLoggedOut(output)) return { provider, loggedIn: false, installed: true };
  return unknown(provider, kind === 'timeout' ? 'Antigravity sign-in check timed out.' : 'Could not check Antigravity sign-in.');
}

async function readGrok(): Promise<ProviderLoginState> {
  const provider = 'grok';
  const { ok, output, kind } = await inspectGrokModels(true);
  if (ok) return { provider, loggedIn: true, installed: true };
  if (kind === 'missing' || isGrokCliMissing(output)) return { provider, loggedIn: false, installed: false };
  if (isGrokCliLoggedOut(output)) return { provider, loggedIn: false, installed: true };
  return unknown(provider, kind === 'timeout' ? 'Grok Build sign-in check timed out.' : 'Could not check Grok Build sign-in.');
}

async function readKimi(): Promise<ProviderLoginState> {
  const provider = 'kimi';
  const status = await kimiAuthStatus();
  if (!status.installed) return { provider, loggedIn: false, installed: false };
  // A Kimi account without a plan is still signed in.
  if (status.purchaseRequired) return { provider, loggedIn: true, installed: true };
  if (status.loggedIn || !status.error || /not (?:signed|logged) in|login required/i.test(status.error)) {
    return { provider, loggedIn: status.loggedIn, installed: true };
  }
  return unknown(provider, status.error);
}

async function readMeta(): Promise<ProviderLoginState> {
  const provider = 'meta';
  const status = await museCodeStatus();
  if (!status.installed) return { provider, loggedIn: false, installed: false };
  if (status.connected) return { provider, loggedIn: true, installed: true };
  if (status.reason === 'muse_login_required') return { provider, loggedIn: false, installed: true };
  return unknown(provider, 'Could not check Muse Code sign-in.');
}

/**
 * The subscription login as the provider sees it. Unlike the turn gates, a
 * Cortex API key does not count here: it is not a sign-in and sign-out leaves
 * it alone.
 */
export function readProviderLoginState(provider: SignOutProvider): Promise<ProviderLoginState> {
  switch (provider) {
    case 'claude': return readClaude();
    case 'codex': return readCodex();
    case 'antigravity': return readAntigravity();
    case 'grok': return readGrok();
    case 'kimi': return readKimi();
    case 'meta': return readMeta();
  }
}

/**
 * Antigravity's ACP server advertises `agentCapabilities.auth.logout` and
 * answers a `logout` request by removing the stored Google login. One
 * short-lived server is started for the call and stopped afterwards.
 */
function agyAcpLogout(): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(findAgyBin(), ['acp'], { stdio: ['pipe', 'pipe', 'pipe'], env: agyEnv(), cwd: os.tmpdir(), windowsHide: true });
    let buffer = '';
    let stderr = '';
    let settled = false;
    const finish = (result: Omit<RunResult, 'stdout' | 'stderr'> & { stdout?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      resolve({ stdout: result.stdout ?? '', stderr: stderr.slice(-2_000), code: result.code, notInstalled: result.notInstalled });
    };
    const timer = setTimeout(() => finish({ code: null, notInstalled: false, stdout: 'Antigravity sign-out timed out.' }), LOGOUT_TIMEOUT_MS);
    const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);

    child.once('error', (error: NodeJS.ErrnoException) => finish({ code: null, notInstalled: error.code === 'ENOENT', stdout: error.message }));
    child.once('close', (code) => finish({ code: code ?? null, notInstalled: false, stdout: 'Antigravity ACP server exited before signing out.' }));
    child.stdin.on('error', () => { /* the server may exit before stdin drains */ });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-8_000); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        let message: { id?: unknown; result?: { agentCapabilities?: { auth?: { logout?: unknown } } }; error?: { message?: unknown } };
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1) {
          if (message.error || !message.result?.agentCapabilities?.auth?.logout) {
            finish({ code: 1, notInstalled: false, stdout: 'This Antigravity CLI version cannot sign out from Cortex. Update agy, or run /logout inside agy.' });
            return;
          }
          send({ jsonrpc: '2.0', id: 2, method: 'logout', params: {} });
        } else if (message.id === 2) {
          const failure = message.error ? String(message.error.message || 'Antigravity sign-out failed.') : '';
          finish({ code: failure ? 1 : 0, notInstalled: false, stdout: failure });
        }
      }
    });
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } });
  });
}

function runLogout(provider: SignOutProvider): Promise<RunResult> {
  switch (provider) {
    case 'claude': return run(findClaudeBin(), ['auth', 'logout'], claudeEnv(), LOGOUT_TIMEOUT_MS);
    case 'codex': return run(findCodexBin(), ['logout'], codexCliEnvironment(), LOGOUT_TIMEOUT_MS);
    case 'antigravity': return agyAcpLogout();
    case 'grok': return run(findGrokBin(), ['logout'], grokEnv(), LOGOUT_TIMEOUT_MS);
    case 'kimi': return run(findKimiBin(), ['logout'], kimiEnv(), LOGOUT_TIMEOUT_MS);
    case 'meta': {
      const bin = findMuseCodeBin();
      if (!bin) return Promise.resolve({ code: null, stdout: '', stderr: '', notInstalled: true });
      return run(bin, ['logout'], museEnv(), LOGOUT_TIMEOUT_MS);
    }
  }
}

/** Status caches and long-lived processes that still hold the old account. */
async function forgetSignedOutAccount(provider: SignOutProvider): Promise<void> {
  if (provider === 'claude') invalidateClaudeCliAuthStatusCache();
  else if (provider === 'codex') {
    invalidateCodexCliAuthStatusCache();
    await retireAppServerPoolAfterSignOut();
  } else if (provider === 'kimi') invalidateKimiAuthStatusCache();
  else if (provider === 'meta') await closeMuseCodeHosts();
  // Antigravity and Grok run one process per turn and their status reads below are forced.
  invalidateAgentModelCatalog(provider);
}

/**
 * Runs the provider's logout and reports the state afterwards. The result is
 * read back from the provider rather than assumed, so a logout that exits 0
 * but leaves a credential behind is reported as a failure.
 */
export async function signOutProvider(provider: SignOutProvider): Promise<ProviderLoginState> {
  const result = await runLogout(provider);
  if (result.notInstalled) {
    throw Object.assign(new Error(`${providerLabel(provider)} is not installed.`), { status: 409 });
  }
  await forgetSignedOutAccount(provider);

  const state = await readProviderLoginState(provider);
  if (state.loggedIn === false) {
    console.info(`[provider-signout] ${provider} signed out`);
    return state;
  }
  const detail = `${result.stderr}${result.stdout}`.trim().slice(0, 300);
  console.warn(`[provider-signout] ${provider} logout did not clear the login`, { exitCode: result.code, detail });
  // A failed command explains itself; a clean exit that left the login does not.
  const message = state.loggedIn === null
    ? `Could not confirm the ${providerLabel(provider)} sign-out.`
    : `${providerLabel(provider)} is still signed in after logout.`;
  throw Object.assign(
    new Error(result.code !== 0 && detail ? `${message} ${detail}` : message),
    { status: 502 },
  );
}

const PROVIDER_LABELS: Record<SignOutProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  grok: 'Grok Build',
  kimi: 'Kimi Code',
  meta: 'Muse Code',
};

export function providerLabel(provider: SignOutProvider): string {
  return PROVIDER_LABELS[provider];
}

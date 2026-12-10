import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { CODEX_HOME_DIR, findCodexBin } from './paths';
import { activeProviderApiKey } from './provider-auth';

export function codexCliEnvironment(): NodeJS.ProcessEnv {
  const env = scrubLocalConciergeProviderEnvironment({ ...process.env });
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'CODEX_HOME') delete env[key];
  env.CODEX_HOME = CODEX_HOME_DIR;
  return env;
}

// `codex login status` prints its result to STDERR ("Logged in using ChatGPT" /
// "Not logged in") and leaves stdout empty — the opposite of `claude auth status`,
// which emits JSON on stdout. So capture both streams and read the combined text.
function runCodexLoginStatus(): { ok: boolean; output: string } {
  const res = spawnSync(findCodexBin(), ['login', 'status'], {
    encoding: 'utf8',
    timeout: 10000,
    env: codexCliEnvironment(),
  });
  if (res.error) throw res.error;
  return {
    ok: res.status === 0,
    output: `${res.stdout || ''}${res.stderr || ''}`,
  };
}

function runCodexLoginStatusAsync(): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(findCodexBin(), ['login', 'status'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: codexCliEnvironment(),
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Timed out while checking Codex CLI login status'));
    }, 10_000);
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (status) => {
      clearTimeout(timer);
      resolve({ ok: status === 0, output: `${stdout}${stderr}` });
    });
  });
}

let asyncAuthCache: { expiresAt: number; value: { loggedIn: boolean; error?: string } } | null = null;
let asyncAuthInFlight: Promise<{ loggedIn: boolean; error?: string }> | null = null;

export const CODEX_CLI_LOGIN_REQUIRED_CODE = 'CODEX_CLI_LOGIN_REQUIRED';
export const CODEX_API_KEY_INVALID_CODE = 'CODEX_API_KEY_INVALID';
export const CODEX_CLI_LOGIN_REQUIRED_MESSAGE =
  'Codex CLI is not logged in. Run codex login, then try again.';

export const CODEX_DOWNLOAD_URL = 'https://openai.com/codex/';

export function codexCliLoginRequiredPayload(message = CODEX_CLI_LOGIN_REQUIRED_MESSAGE) {
  return {
    error: message,
    code: CODEX_CLI_LOGIN_REQUIRED_CODE,
    loginCommand: 'codex login',
    // Only offer a download when nothing is installed; a signed-out install
    // just needs `codex login` and a retry.
    ...(isCodexInstalled()
      ? {}
      : { actionUrl: CODEX_DOWNLOAD_URL, actionLabel: 'Download Codex', actionKind: 'download' }),
  };
}

// findCodexBin falls back to a bare/default path when nothing resolves, so the
// binary only counts as installed when that path actually exists. The macOS
// Codex app bundles its own CLI, so its bundle also counts.
function isCodexInstalled(): boolean {
  try {
    const bin = findCodexBin();
    if (path.isAbsolute(bin) && fs.existsSync(bin)) return true;
  } catch { /* treat as not installed */ }
  return process.platform === 'darwin' && fs.existsSync('/Applications/Codex.app');
}

export function isCodexCliLoginRequiredError(value: unknown): boolean {
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? value.message
        : JSON.stringify(value || '');
  return (
    isCodexCliLoggedOutStatusText(text) ||
    /not logged in|login required|auth(?:entication)? required|no access token|auth file not found|api-key auth|invalid api key|no api key|unauthori[sz]ed|codex login|\b401\b|\b403\b/i.test(
      text,
    )
  );
}

/** A managed-key rejection must reopen key setup, not the subscription login. */
export function isCodexManagedApiKeyFailure(value: unknown): boolean {
  if ((value as { code?: unknown } | null)?.code === 'CODEX_API_KEY_ACTIVATION_FAILED') return true;
  if ((value as { code?: unknown } | null)?.code === CODEX_API_KEY_INVALID_CODE) return true;
  if (!activeProviderApiKey('codex')) return false;
  return isCodexCliLoginRequiredError(value);
}

// `codex login status` prints "Logged in using ChatGPT" when authenticated and
// "Not logged in" otherwise — plain text, not JSON (unlike `claude auth status`).
export function isCodexCliLoggedOutStatusText(text: string): boolean {
  return /not logged in/i.test(text.trim());
}

function isCodexCliLoggedInStatusText(text: string): boolean {
  const trimmed = text.trim();
  return /logged in/i.test(trimmed) && !/not logged in/i.test(trimmed);
}

export function ensureCodexCliLoggedIn(): void {
  if (activeProviderApiKey('codex')) return;
  let result: { ok: boolean; output: string };
  try {
    result = runCodexLoginStatus();
  } catch (e: any) {
    // A spawn failure (e.g. the binary can't be found) is a real error, not a
    // logged-out signal — surface it as a 500 so it isn't masked as "log in".
    throw Object.assign(new Error(e?.message || 'Could not check Codex CLI login status'), {
      status: 500,
    });
  }

  if (result.ok && isCodexCliLoggedInStatusText(result.output)) return;

  throw Object.assign(new Error(CODEX_CLI_LOGIN_REQUIRED_MESSAGE), {
    status: 401,
    code: CODEX_CLI_LOGIN_REQUIRED_CODE,
  });
}

export function codexCliAuthStatus(): { loggedIn: boolean; error?: string } {
  if (activeProviderApiKey('codex')) return { loggedIn: true };
  try {
    const { ok, output } = runCodexLoginStatus();
    return { loggedIn: ok && isCodexCliLoggedInStatusText(output) };
  } catch (e: any) {
    return { loggedIn: false, error: e?.message || 'Could not check Codex CLI login status' };
  }
}

/** A sign-out must not hide behind a cached "logged in" answer. */
export function invalidateCodexCliAuthStatusCache(): void {
  asyncAuthCache = null;
}

/** Advisory request-path variant; fresh turn checks retain their existing API. */
export async function codexCliAuthStatusAsync(): Promise<{ loggedIn: boolean; error?: string }> {
  if (activeProviderApiKey('codex')) return { loggedIn: true };
  if (asyncAuthCache && asyncAuthCache.expiresAt > Date.now()) return asyncAuthCache.value;
  if (!asyncAuthInFlight) {
    asyncAuthInFlight = runCodexLoginStatusAsync()
      .then(({ ok, output }) => ({ loggedIn: ok && isCodexCliLoggedInStatusText(output) }))
      .catch((error: any) => ({ loggedIn: false, error: error?.message || 'Could not check Codex CLI login status' }))
      .then((value) => {
        // Do not hide a newly completed login or recovery behind a stale failure.
        asyncAuthCache = value.loggedIn
          ? { expiresAt: Date.now() + 60_000, value }
          : null;
        return value;
      })
      .finally(() => { asyncAuthInFlight = null; });
  }
  return asyncAuthInFlight;
}

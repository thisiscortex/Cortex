import { execFile, execFileSync } from 'child_process';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin } from './paths';
import { activeProviderApiKey } from './provider-auth';

export const CLAUDE_CLI_LOGIN_REQUIRED_CODE = 'CLAUDE_CLI_LOGIN_REQUIRED';
export const CLAUDE_API_KEY_INVALID_CODE = 'CLAUDE_API_KEY_INVALID';
export const CLAUDE_CLI_LOGIN_REQUIRED_MESSAGE =
  'Claude CLI authentication needs attention. Sign in or renew your login, then try again.';

export function claudeCliLoginRequiredPayload(message = CLAUDE_CLI_LOGIN_REQUIRED_MESSAGE) {
  return {
    error: message,
    code: CLAUDE_CLI_LOGIN_REQUIRED_CODE,
    loginCommand: 'claude auth login',
  };
}

export function isClaudeCliLoginRequiredError(value: unknown): boolean {
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? value.message
        : JSON.stringify(value || '');
  return (
    isClaudeCliLoggedOutStatusText(text) ||
    /not logged in|login required|login expired|auth(?:entication)? required|invalid api key|no api key|unauthori[sz]ed|claude auth login|claude login|\b401\b/i.test(text)
  );
}

/** API-key failures must open the replace-key surface, never the OAuth login. */
export function isClaudeManagedApiKeyFailure(value: unknown): boolean {
  if ((value as { code?: unknown } | null)?.code === CLAUDE_API_KEY_INVALID_CODE) return true;
  if (!activeProviderApiKey('claude')) return false;
  return isClaudeCliLoginRequiredError(value);
}

/**
 * Decides whether a failed Claude turn should raise the sign-in gate. Failure
 * text is matched heuristically, so a match alone never proves a sign-out. A
 * carried login-required code is trusted: a failed preflight already ran
 * `claude auth status`, and the turn runner sets it for CLI-flagged
 * authentication failures (a revoked or unrefreshable token, which the status
 * probe cannot see). Any other match is confirmed with a fresh status probe;
 * an inconclusive probe keeps the original error instead of forcing a re-login.
 */
export async function isClaudeCliLoginRequiredFailure(error: unknown): Promise<boolean> {
  if (isClaudeManagedApiKeyFailure(error)) return false;
  if ((error as { code?: unknown } | null)?.code === CLAUDE_CLI_LOGIN_REQUIRED_CODE) {
    recordClaudeLoginFailure(error, 'login-required code');
    return true;
  }
  if (!isClaudeCliLoginRequiredError(error)) return false;
  const status = await claudeCliAuthStatusAsync();
  const signedOut = !status.loggedIn && !status.error;
  if (signedOut) recordClaudeLoginFailure(error, 'confirmed by auth status');
  return signedOut;
}

// Imported lazily: the diagnostics module depends on claude-oauth, which imports this file.
function recordClaudeLoginFailure(error: unknown, reason: string): void {
  const raw = error instanceof Error ? error.message
    : typeof (error as { message?: unknown } | null)?.message === 'string' ? (error as { message: string }).message
      : typeof error === 'string' ? error : JSON.stringify(error ?? '');
  const message = String(raw).slice(0, 300);
  void import('./claude-auth-diagnostics').then(async (diagnostics) => {
    diagnostics.logClaudeAuthEvent('Claude turn raised the sign-in gate', {
      reason, message, login: diagnostics.describeCredential(await diagnostics.readClaudeCredentialShape()),
      stores: await diagnostics.describeClaudeLoginStores(),
    }, await diagnostics.claudeProcessSnapshot());
  }).catch(() => {});
}

export function isClaudeCliLoggedOutStatusText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  try {
    const data = JSON.parse(trimmed);
    return data?.loggedIn === false && (data.authMethod === 'none' || data.apiProvider === 'firstParty');
  } catch {
    return /"loggedIn"\s*:\s*false/.test(trimmed) && /"authMethod"\s*:\s*"none"/.test(trimmed);
  }
}

export interface ClaudeCliLaunchOptions {
  /** Internal verifier hook. Production callers leave this empty. */
  binPath?: string;
  /** Internal verifier argv inserted before Claude's production argv. */
  binArgsPrefix?: readonly string[];
  /** Internal verifier override for `--system-prompt-snapshot` support. */
  systemPromptSnapshotSupport?: boolean;
}

export function ensureClaudeCliLoggedIn(options: ClaudeCliLaunchOptions = {}): void {
  // Cortex-managed API-key auth is supplied to the actual Claude invocation
  // through apiKeyHelper. `claude auth status` only describes stored OAuth.
  if (!options.binPath && activeProviderApiKey('claude')) return;
  let output = '';
  try {
    output = execFileSync(options.binPath || findClaudeBin(), [...(options.binArgsPrefix || []), 'auth', 'status'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
    });
  } catch (e: any) {
    const text = e?.stdout || e?.stderr || e?.message || '';
    throw Object.assign(
      new Error(isClaudeCliLoginRequiredError(text) ? CLAUDE_CLI_LOGIN_REQUIRED_MESSAGE : text || 'Could not check Claude CLI login status'),
      { status: isClaudeCliLoginRequiredError(text) ? 401 : 500, code: isClaudeCliLoginRequiredError(text) ? CLAUDE_CLI_LOGIN_REQUIRED_CODE : undefined },
    );
  }

  try {
    const status = JSON.parse(output);
    if (status?.loggedIn === true) return;
  } catch {
    if (/loggedIn["':\s]+true/i.test(output)) return;
  }

  throw Object.assign(new Error(CLAUDE_CLI_LOGIN_REQUIRED_MESSAGE), {
    status: 401,
    code: CLAUDE_CLI_LOGIN_REQUIRED_CODE,
  });
}

export function claudeCliAuthStatus(): { loggedIn: boolean; error?: string } {
  if (activeProviderApiKey('claude')) return { loggedIn: true };
  try {
    const output = execFileSync(findClaudeBin(), ['auth', 'status'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10000,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
    });
    try {
      const status = JSON.parse(output);
      return { loggedIn: status?.loggedIn === true };
    } catch {
      return { loggedIn: /loggedIn["':\s]+true/i.test(output) };
    }
  } catch (e: any) {
    const text = e?.stdout || e?.stderr || e?.message || '';
    if (isClaudeCliLoginRequiredError(text)) return { loggedIn: false };
    return { loggedIn: false, error: text || 'Could not check Claude CLI login status' };
  }
}

type ClaudeAuthStatus = { loggedIn: boolean; error?: string };
let asyncAuthCache: { expiresAt: number; value: ClaudeAuthStatus } | null = null;
let asyncAuthInFlight: Promise<ClaudeAuthStatus> | null = null;

/** A sign-out must not hide behind a cached "logged in" answer. */
export function invalidateClaudeCliAuthStatusCache(): void {
  asyncAuthCache = null;
}

/** Advisory status only; actual turns still use the fresh authentication check. */
export async function claudeCliAuthStatusAsync(): Promise<ClaudeAuthStatus> {
  if (activeProviderApiKey('claude')) return { loggedIn: true };
  if (asyncAuthCache && asyncAuthCache.expiresAt > Date.now()) return asyncAuthCache.value;
  if (!asyncAuthInFlight) {
    asyncAuthInFlight = new Promise<string>((resolve, reject) => {
      const child = execFile(findClaudeBin(), ['auth', 'status'], {
        encoding: 'utf8',
        timeout: 10000,
        windowsHide: true,
        env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
      }, (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stdout, stderr }));
        else resolve(stdout);
      });
      child.stdin?.end();
    }).then((output): ClaudeAuthStatus => {
      try { return { loggedIn: JSON.parse(output)?.loggedIn === true }; }
      catch { return { loggedIn: /loggedIn["':\s]+true/i.test(output) }; }
    }).catch((error): ClaudeAuthStatus => {
      const text = error?.stdout || error?.stderr || error?.message || '';
      return isClaudeCliLoginRequiredError(text)
        ? { loggedIn: false }
        : { loggedIn: false, error: text || 'Could not check Claude CLI login status' };
    }).then((value) => {
      // A login completed after a negative/error probe must be visible on retry.
      asyncAuthCache = value.loggedIn && !value.error
        ? { expiresAt: Date.now() + 60_000, value }
        : null;
      return value;
    }).finally(() => { asyncAuthInFlight = null; });
  }
  return asyncAuthInFlight;
}

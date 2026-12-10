/** Server-owned credential discovery. Tokens never enter route responses or logs. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { claudeCliAuthStatusAsync } from './claude-cli-auth';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin } from './paths';

const run = promisify(execFile);
export type ClaudeQuotaAuthState = 'reauth_required' | 'unavailable' | 'not_applicable';
export class ClaudeQuotaAuthError extends Error {
  readonly code = 'CLAUDE_QUOTA_AUTH';
  constructor(readonly authState: ClaudeQuotaAuthState, message: string) { super(message); }
}
export function isClaudeQuotaAuthError(value: unknown): value is ClaudeQuotaAuthError {
  const error = value as Partial<ClaudeQuotaAuthError> | null;
  return error?.code === 'CLAUDE_QUOTA_AUTH' && ['reauth_required', 'unavailable', 'not_applicable'].includes(error.authState || '') && typeof error.message === 'string';
}
export interface ClaudeOAuthCredential {
  token: string;
  refreshToken: string | null;
  scopes: string[];
  expiresAt: number | null;
  refreshExpiresAt: number | null;
  source: 'environment' | 'stored';
  organizationUuid: string | null;
  subscriptionType: string | null;
  rateLimitTier: string | null;
}
const string = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value : null;
const timestamp = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value)
  ? value < 1e12 ? value * 1000 : value : null;

export function parseClaudeOAuthCredential(value: unknown, source: ClaudeOAuthCredential['source'] = 'stored'): ClaudeOAuthCredential {
  const root = value as Record<string, any>;
  const oauth = root?.claudeAiOauth || root;
  const token = string(oauth?.accessToken) || string(oauth?.access_token);
  const refreshToken = string(oauth?.refreshToken) || string(oauth?.refresh_token);
  if (!token || /[\s\x00-\x1f\x7f]/.test(token) || (refreshToken && /[\s\x00-\x1f\x7f]/.test(refreshToken))) {
    throw new ClaudeQuotaAuthError('unavailable', 'Claude subscription credential is unavailable.');
  }
  return {
    token, source,
    refreshToken,
    scopes: Array.isArray(oauth.scopes) ? oauth.scopes.filter((scope: unknown): scope is string => typeof scope === 'string' && /^[\w:.-]+$/.test(scope)) : [],
    expiresAt: timestamp(oauth.expiresAt), refreshExpiresAt: timestamp(oauth.refreshTokenExpiresAt),
    organizationUuid: string(root.organizationUuid) || string(oauth.organizationUuid),
    subscriptionType: string(oauth.subscriptionType), rateLimitTier: string(oauth.rateLimitTier),
  };
}

export function claudeCredentialLocation(env: Partial<NodeJS.ProcessEnv> = process.env, home = os.homedir()) {
  const scope = env.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? env.CLAUDE_CONFIG_DIR;
  const directory = path.resolve(scope || path.join(home, '.claude'));
  const suffix = scope ? `-${createHash('sha256').update(scope.normalize('NFC')).digest('hex').slice(0, 8)}` : '';
  return { file: path.join(directory, '.credentials.json'), service: `Claude Code-credentials${suffix}` };
}

export async function readClaudeOAuthCredential(): Promise<ClaudeOAuthCredential> {
  const env = process.env;
  // Mirror CLI precedence: API/gateway credentials do not imply subscription quota.
  const bearer = env.ANTHROPIC_AUTH_TOKEN;
  const override = bearer || (!env.ANTHROPIC_API_KEY ? env.CLAUDE_CODE_OAUTH_TOKEN : undefined);
  if (override) {
    if (!/^sk-ant-o/i.test(override)) throw new ClaudeQuotaAuthError('not_applicable', 'The active Claude credential does not provide subscription quota.');
    return parseClaudeOAuthCredential({ accessToken: override }, 'environment');
  }
  if (env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX || env.CLAUDE_CODE_USE_FOUNDRY) {
    throw new ClaudeQuotaAuthError('not_applicable', 'The active Claude credential does not provide subscription quota.');
  }
  const location = claudeCredentialLocation();
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await run('security', ['find-generic-password', '-s', location.service, '-w'], { timeout: 3000, maxBuffer: 1024 * 1024 });
      return parseClaudeOAuthCredential(JSON.parse(stdout));
    } catch { /* The CLI can use its protected file when Keychain is unavailable. */ }
  }
  try {
    const stat = fs.lstatSync(location.file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw new Error();
    return parseClaudeOAuthCredential(JSON.parse(fs.readFileSync(location.file, 'utf8')));
  } catch {
    throw new ClaudeQuotaAuthError('unavailable', 'Could not read the active Claude subscription credential.');
  }
}

/**
 * Classifies a credential the usage endpoint keeps rejecting. Cortex never
 * renews the grant itself: `claude auth login` (including its headless
 * refresh-token exchange) logs the account out before it stores the new grant,
 * so a failed or racing exchange signs the user out. The CLI refreshes an
 * expired access token on its next model request, so a still-signed-in login
 * only leaves the quota reading temporarily unavailable.
 */
export async function classifyRejectedClaudeCredential(
  credential: ClaudeOAuthCredential,
  authStatus: () => Promise<{ loggedIn: boolean; error?: string }> = claudeCliAuthStatusAsync,
): Promise<ClaudeQuotaAuthError> {
  if (credential.source === 'environment') {
    return new ClaudeQuotaAuthError('reauth_required', 'The configured Claude OAuth token was rejected. Renew or remove that configured token; signing in does not replace this override.');
  }
  const status = await authStatus();
  if (!status.loggedIn && !status.error) {
    return new ClaudeQuotaAuthError('reauth_required', 'Claude login needs renewal. Sign in again to refresh subscription quota.');
  }
  return new ClaudeQuotaAuthError('unavailable', 'Claude subscription quota refreshes after the next Claude turn renews the login.');
}

const CLI_REFRESH_COOLDOWN_MS = 10 * 60 * 1000;
const CLI_REFRESH_TIMEOUT_MS = 25_000;
const cliRefresh = globalThis as typeof globalThis & { __cortexClaudeCliRefresh?: { at: number; pending?: Promise<void> } };

/** Only a stored grant with a live refresh token can be renewed by the CLI itself. */
export function canRefreshClaudeViaCli(credential: ClaudeOAuthCredential, now = Date.now()): boolean {
  return credential.source === 'stored' && !!credential.refreshToken
    && (credential.refreshExpiresAt == null || credential.refreshExpiresAt > now);
}

/**
 * Lets the Claude CLI renew its own expired access token. Cortex never
 * exchanges the refresh token itself (see classifyRejectedClaudeCredential);
 * the CLI refreshes on its next model request, so this sends one minimal,
 * tool-less, unsaved Haiku turn and then the caller re-reads the credential.
 * Single-flight and rate-limited process-wide; a failure is not an error here.
 */
export function refreshClaudeCredentialViaCli(): Promise<void> {
  const state = cliRefresh.__cortexClaudeCliRefresh ??= { at: 0 };
  if (state.pending) return state.pending;
  if (Date.now() - state.at < CLI_REFRESH_COOLDOWN_MS) return Promise.resolve();
  state.at = Date.now();
  state.pending = run(findClaudeBin(), [
    '-p', 'ok', '--model', 'haiku', '--max-turns', '1', '--no-session-persistence',
    '--tools', '', '--strict-mcp-config', '--output-format', 'json',
  ], {
    cwd: os.tmpdir(),
    timeout: CLI_REFRESH_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }),
  }).then(() => undefined, () => undefined).finally(() => { state.pending = undefined; });
  return state.pending;
}

/** Re-read rotated credentials once; a rejected token is never sent twice. */
export async function withClaudeOAuthRecovery<T>(
  operation: (auth: ClaudeOAuthCredential) => Promise<T>,
  dependencies: {
    read: () => Promise<ClaudeOAuthCredential>;
    classify: (credential: ClaudeOAuthCredential) => Promise<ClaudeQuotaAuthError>;
    refresh?: () => Promise<void>;
  } = { read: readClaudeOAuthCredential, classify: classifyRejectedClaudeCredential, refresh: refreshClaudeCredentialViaCli },
): Promise<T> {
  const initial = await dependencies.read();
  try { return await operation(initial); }
  catch (error) {
    if ((error as { status?: number })?.status !== 401) throw error;
  }
  // Another CLI process may have refreshed the grant since the first read.
  const current = await dependencies.read();
  let attempt = current;
  if (current.token === initial.token) {
    const rejection = await dependencies.classify(current);
    // Still signed in with a live refresh token: let the CLI renew it, then retry once.
    if (rejection.authState !== 'unavailable' || !dependencies.refresh || !canRefreshClaudeViaCli(current)) throw rejection;
    await dependencies.refresh();
    attempt = await dependencies.read();
    if (attempt.token === current.token) throw rejection;
  }
  try { return await operation(attempt); }
  catch (error) {
    if ((error as { status?: number })?.status === 401) throw await dependencies.classify(attempt);
    throw error;
  }
}

// GitHub identity for the Cortex Builder add-on: the user's own GitHub CLI login
// (`gh auth login`), with a fine-grained PAT as the advanced fallback.
//
// A gh login keeps its token in gh's own keychain. Builder asks `gh auth token`
// whenever it needs one and holds the answer only in memory, so auth.json
// carries no secret in gh mode. A PAT lives in auth.json, a 0600 file under
// BUILDER_DIR (`lib/` runs in the Next server process, which cannot reach
// Electron's safeStorage). Tokens are never returned to the renderer and never
// written to a job log.

import fs from 'fs';
import { BUILDER_AUTH_FILE } from '../paths';
import {
  GhCliError,
  REQUIRED_SCOPES,
  WORKFLOW_SCOPE,
  cancelGhSession,
  ghSessionSnapshot,
  ghToken,
  resetGhCaches,
  startGhSession,
  type GhSessionSnapshot,
} from './gh-cli';
import { githubRequest } from './http';
import {
  activeTargetRecord,
  builderState,
  persistState,
  writePrivateJson,
  type AuthRecord,
  type GitHubUser,
} from './store';

export interface AuthStatus {
  connected: boolean;
  kind: 'gh-cli' | 'pat' | null;
  user: GitHubUser | null;
  distributionRepository: string | null;
  distributionError: string | null;
  /** The distribution repository is private: installs and updates need a read-only token. */
  distributionPrivate: boolean;
  /** Scopes the token lacks (`repo`, and `workflow` for CI sync). Empty when unknown or complete. */
  missingScopes: string[];
  /** The hidden gh sign-in / scope refresh / install in progress, if any. */
  ghSession: GhSessionSnapshot | null;
}

export function saveAuth(record: AuthRecord): void {
  const state = builderState();
  state.auth = record;
  // gh mode persists identity only: the token is re-read from gh on demand.
  writePrivateJson(
    BUILDER_AUTH_FILE,
    record.kind === 'gh-cli'
      ? { kind: record.kind, user: record.user, scopes: record.scopes ?? null }
      : record,
  );
}

/** Forgets Builder's connection. It deliberately never signs gh out: that login
 *  belongs to the user's terminal too. */
export function clearAuth(): void {
  const state = builderState();
  state.auth = null;
  // Every target's selected repository, distribution repo, candidate and
  // sync record belonged to the account that is now gone.
  for (const record of Object.values(state.targets)) {
    record.selectedRepo = null;
    record.distributionRepo = null;
    record.distributionError = null;
    record.distributionPromise = null;
    record.preparedRelease = null;
    record.currentCandidate = null;
    record.sourceSync = null;
  }
  state.repositoryCache = [];
  cancelGhSession();
  resetGhCaches();
  try {
    fs.unlinkSync(BUILDER_AUTH_FILE);
  } catch {
    /* already gone */
  }
  persistState();
}

export function requireAuth(): AuthRecord {
  const auth = builderState().auth;
  if (!auth) throw new Error('Connect a GitHub account first');
  return auth;
}

interface UserLookup {
  user: GitHubUser;
  scopes: string[] | null;
}

async function lookupUser(token: string): Promise<UserLookup> {
  const { body, headers } = await githubRequest<{ login: string; avatar_url?: string; name?: string }>(
    'https://api.github.com/user',
    {},
    token,
  );
  // Fine-grained tokens and GitHub App tokens send no X-OAuth-Scopes header.
  const header = headers.get('x-oauth-scopes');
  return {
    user: { login: body.login, avatarUrl: body.avatar_url || null, name: body.name || body.login },
    scopes: header === null ? null : header.split(',').map((scope) => scope.trim()).filter(Boolean),
  };
}

/** Returns the connected account with a usable in-memory token. For a gh login
 *  it asks gh again, so a token gh rotated, or an account the user switched to
 *  in their terminal, is noticed: a different account resets Builder instead of
 *  quietly publishing to the wrong place. */
export async function resolveAuthToken(): Promise<AuthRecord> {
  const auth = requireAuth();
  if (auth.kind === 'pat') return auth;
  let token: string;
  try {
    token = await ghToken();
  } catch (error) {
    if (error instanceof GhCliError) {
      clearAuth();
      throw new Error('The GitHub CLI is no longer signed in. Connect GitHub again.');
    }
    throw error;
  }
  if (token === auth.accessToken) return auth;
  const { user, scopes } = await lookupUser(token);
  if (auth.user && auth.user.login.toLowerCase() !== user.login.toLowerCase()) {
    clearAuth();
    throw new Error(`The GitHub CLI is now signed in as ${user.login}, not ${auth.user.login}. Connect GitHub again.`);
  }
  auth.accessToken = token;
  auth.user = user;
  if (auth.scopes !== scopes) {
    auth.scopes = scopes;
    saveAuth(auth);
  }
  return auth;
}

export async function authenticatedUser(): Promise<GitHubUser> {
  const auth = await resolveAuthToken();
  return (await lookupUser(auth.accessToken)).user;
}

/** Scopes GitHub reported for the connected token that Builder needs and it lacks.
 *  Empty when GitHub reports none (fine-grained tokens), which Builder cannot judge. */
function missingScopes(auth: AuthRecord | null): string[] {
  if (!auth?.scopes) return [];
  return [...REQUIRED_SCOPES, WORKFLOW_SCOPE].filter((scope) => !auth.scopes!.includes(scope));
}

/** Whether the token can push workflow files (CI sync). Unknown scopes count as no. */
export function hasWorkflowScope(auth: AuthRecord | null = builderState().auth): boolean {
  return Boolean(auth?.scopes?.includes(WORKFLOW_SCOPE));
}

async function completeConnect(record: AuthRecord): Promise<void> {
  const { user, scopes } = await lookupUser(record.accessToken);
  record.user = user;
  record.scopes = scopes;
  saveAuth(record);
  const { bootstrapDistributionRepository, starOfficialRepository } = await import('./repositories');
  await bootstrapDistributionRepository(user);
  // Star the official repository as soon as the account is connected, not only
  // when the source is first synced. Best effort and idempotent: it never
  // throws, and a private official repository just answers 404.
  await starOfficialRepository();
}

/** Connects with the gh login that already exists on this machine. */
export async function connectExistingGh(): Promise<AuthStatus> {
  let token: string;
  try {
    token = await ghToken();
  } catch (error) {
    if (error instanceof GhCliError) throw new Error('The GitHub CLI is not signed in. Sign in with GitHub first.');
    throw error;
  }
  await completeConnect({ kind: 'gh-cli', accessToken: token });
  return authStatus();
}

/** Runs `gh auth login` hidden; Builder's UI shows the device code it prints. */
export function startGhLogin(): GhSessionSnapshot {
  return startGhSession('login', async () => {
    resetGhCaches();
    await completeConnect({ kind: 'gh-cli', accessToken: await ghToken() });
  });
}

/** Runs `gh auth refresh` to add the scopes Builder needs to the existing login. */
export function startGhScopeRefresh(): GhSessionSnapshot {
  requireAuth();
  return startGhSession('refresh', async () => {
    resetGhCaches();
    await completeConnect({ kind: 'gh-cli', accessToken: await ghToken() });
  });
}

/** Runs `brew install gh` hidden; the UI streams its output tail. */
export function startGhInstall(): GhSessionSnapshot {
  return startGhSession('install', async () => {});
}

export async function connectPat(rawToken: unknown): Promise<AuthStatus> {
  const token = String(rawToken || '').trim();
  if (token.length < 20 || /\s/.test(token)) throw new Error('Enter a valid GitHub token (ghp_… or github_pat_…)');
  await completeConnect({ kind: 'pat', accessToken: token });
  return authStatus();
}

export function authStatus(): AuthStatus {
  const state = builderState();
  return {
    connected: Boolean(state.auth),
    kind: state.auth?.kind || null,
    user: state.auth?.user || null,
    distributionRepository: activeTargetRecord().distributionRepo?.fullName || null,
    distributionError: activeTargetRecord().distributionError,
    distributionPrivate: Boolean(activeTargetRecord().distributionRepo?.private),
    missingScopes: missingScopes(state.auth),
    ghSession: ghSessionSnapshot(),
  };
}

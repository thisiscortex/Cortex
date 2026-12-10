// Repository discovery, selection, and the public distribution repository that
// receives every published release. Ported from cortex-builder-app/builder/main.js.
//
// Every function here operates on one Builder target's own distribution/source
// repository naming (target.release.distRepoName / sourceRepoName /
// tagPrefix) and its own state record — Cortex and CallBot each get their own
// distribution repo, source repo, and tag namespace under the same GitHub
// account. Only the account connection and the repository list are shared.

import { envOverride, targetWorkspaceIfReady } from '../cortex-develop-source';
import { officialRepository, peekSourceMode, resolveSourceMode, workspaceSourceMode, type SourceMode } from './source-mode';
import { activeBuilderTarget } from './workspace';
import type { BuilderTarget } from './target-types';
import { githubRequest, type GitHubError } from './http';
import {
  canPublishRepository,
  canReadRepository,
  distributionRepository,
  normalizeRepository,
  parseReleaseSourceMetadata,
} from './core';
import {
  activeTargetRecord,
  builderConfig,
  builderState,
  persistState,
  targetRecord,
  type BuilderTargetRecord,
  type GitHubUser,
  type Repository,
} from './store';
import { authenticatedUser, resolveAuthToken } from './auth';

interface RawRepository {
  id: number;
  full_name: string;
  private?: boolean;
  default_branch?: string;
  clone_url: string;
  owner?: { login?: string };
  fork?: boolean;
  parent?: { full_name?: string };
  source?: { full_name?: string };
  permissions?: { pull?: boolean; push?: boolean; admin?: boolean };
}

function token(): string | undefined {
  return builderState().auth?.accessToken;
}

/** github.com/new with the form prefilled, so the user only presses Create. */
export function newRepositoryUrl(owner: string, name: string, visibility: 'public' | 'private', description: string): string {
  const params = new URLSearchParams({ owner, name, visibility, description });
  return `https://github.com/new?${params.toString()}`;
}

export function targetDistributionRepoName(target: BuilderTarget): string {
  const name = envOverride(target.release.distRepoNameEnvVar) || target.release.distRepoName;
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || ['.', '..'].includes(name)) {
    return target.release.distRepoName;
  }
  return name;
}

export function repositoryShape(repo: RawRepository): Repository {
  return {
    id: repo.id,
    fullName: repo.full_name,
    private: Boolean(repo.private),
    defaultBranch: repo.default_branch || 'main',
    cloneUrl: repo.clone_url,
    owner: repo.owner?.login,
    fork: Boolean(repo.fork),
    permissions: repo.permissions ?? null,
  };
}

/** The renderer and the MCP bridge only ever see this shape — no clone URL, no
 *  token-bearing field. */
export function publicRepositoryShape(repo: Repository | null) {
  if (!repo) return null;
  return {
    id: repo.id,
    fullName: repo.fullName,
    private: Boolean(repo.private),
    defaultBranch: repo.defaultBranch,
    owner: repo.owner ?? null,
    fork: Boolean(repo.fork),
    permissions: repo.permissions
      ? {
        pull: Boolean(repo.permissions.pull),
        push: Boolean(repo.permissions.push),
        admin: Boolean(repo.permissions.admin),
      }
      : null,
  };
}

/** The distribution repository Builder cached may no longer be the one this
 *  target is configured for (a renamed repository, or an override changed): using
 *  it would publish to the wrong place. Forget it so it is looked up again. */
export function reconcileDistributionRepository(target: BuilderTarget = activeBuilderTarget()): void {
  const record = targetRecord(target.id);
  const login = builderState().auth?.user?.login;
  if (!record.distributionRepo || !login) return;
  const expected = `${login}/${targetDistributionRepoName(target)}`.toLowerCase();
  if (record.distributionRepo.fullName.toLowerCase() === expected) return;
  record.distributionRepo = null;
  record.distributionError = null;
  record.preparedRelease = null;
  record.currentCandidate = null;
  persistState();
  void bootstrapDistributionRepository(builderState().auth?.user, target).catch(() => { /* surfaced as distributionError */ });
}

export async function ensureDistributionRepository(
  target: BuilderTarget = activeBuilderTarget(),
  user: GitHubUser | undefined = builderState().auth?.user,
  { force = false }: { force?: boolean } = {},
): Promise<Repository> {
  const record: BuilderTargetRecord = targetRecord(target.id);
  if (!user?.login) throw new Error('GitHub account identity is unavailable');
  // A cached repository can disappear between releases (deleted on GitHub, or
  // the App installation stopped covering it), so callers that hit a 404 re-run
  // this with force to recheck GitHub and recreate it when it is gone.
  if (force) {
    record.distributionRepo = null;
    record.distributionError = null;
  }
  if (record.distributionPromise) return record.distributionPromise;
  const name = targetDistributionRepoName(target);
  const fullName = distributionRepository(user.login, name);
  const distributionPrivate = builderConfig().githubDistributionPrivate;
  record.distributionPromise = (async () => {
    await resolveAuthToken();
    let response = await githubRequest<RawRepository>(
      `https://api.github.com/repos/${fullName}`,
      { allowStatuses: [404] },
      token(),
    );
    if (response.status === 404) {
      await githubRequest('https://api.github.com/user/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: `${distributionPrivate ? 'Private' : 'Public'} ${target.displayName} builds published by Cortex Builder.`,
          private: distributionPrivate,
          auto_init: true,
          has_issues: false,
          has_projects: false,
          has_wiki: false,
        }),
      }, token());
      response = await githubRequest<RawRepository>(`https://api.github.com/repos/${fullName}`, {}, token());
    }
    const repo = response.body;
    if (repo.owner?.login?.toLowerCase() !== user.login.toLowerCase()) {
      throw new Error(`Distribution repository must be owned by ${user.login}`);
    }
    // A private distribution repository is supported: the release driver reads
    // its visibility, publishes with the token, and the install command asks for
    // a read-only GH_TOKEN instead of a public URL. Visibility is never changed.
    if (!canPublishRepository(repo)) {
      throw new Error(`${fullName} exists but Cortex Builder does not have write access`);
    }
    const defaultBranch = repo.default_branch || 'main';
    const head = await githubRequest(
      `https://api.github.com/repos/${fullName}/commits/${encodeURIComponent(defaultBranch)}`,
      { allowStatuses: [404, 409] },
      token(),
    );
    if (head.status !== 200) {
      await githubRequest(`https://api.github.com/repos/${fullName}/contents/README.md`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Initialize ${target.displayName} build repository`,
          content: Buffer.from(`# ${target.displayName} builds\n\nRelease artifacts published by Cortex Builder.\n`).toString('base64'),
        }),
      }, token());
    }
    record.distributionRepo = repositoryShape({ ...repo, default_branch: defaultBranch });
    record.distributionError = null;
    // product-channel.ts pairs this with lastPublished to decide where an
    // App Store product installs from, so it has to survive a restart.
    persistState();
    return record.distributionRepo;
  })().catch(async (error: GitHubError) => {
    const permissionDenied = error.status === 403 || error.status === 404;
    const permissionHint = permissionDenied
      ? ` Cortex Builder could not reach or create ${fullName}. The GitHub login needs the "repo" scope (a fine-grained token needs Administration: write and Contents: write on ${fullName}).`
      : '';
    record.distributionError = `${error.message}${permissionHint}`;
    throw error;
  }).finally(() => {
    record.distributionPromise = null;
  });
  return record.distributionPromise;
}

/** Runs a distribution-repository read/write, recreating the repository once
 *  when GitHub reports it missing. Without this a repository deleted after it
 *  was cached fails every later release with a bare "Not Found". */
export async function withDistributionRepository<T>(
  run: (repo: Repository) => Promise<T>,
  target: BuilderTarget = activeBuilderTarget(),
): Promise<T> {
  const state = builderState();
  const record = targetRecord(target.id);
  const repo = record.distributionRepo || await ensureDistributionRepository(target, state.auth?.user);
  try {
    return await run(repo);
  } catch (error) {
    if ((error as GitHubError)?.status !== 404) throw error;
    return run(await ensureDistributionRepository(target, state.auth?.user, { force: true }));
  }
}

export async function bootstrapDistributionRepository(
  user: GitHubUser | undefined = builderState().auth?.user,
  target: BuilderTarget = activeBuilderTarget(),
  options: { force?: boolean } = {},
): Promise<Repository | null> {
  try {
    return await ensureDistributionRepository(target, user, options);
  } catch {
    return null;
  }
}

export async function listRepositories(): Promise<Repository[]> {
  const state = builderState();
  const target = activeBuilderTarget();
  await resolveAuthToken();
  const auth = state.auth;
  if (!auth) throw new Error('Connect a GitHub account first');
  if (!targetRecord(target.id).distributionRepo) await bootstrapDistributionRepository(auth.user, target);
  const repos: RawRepository[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const { body } = await githubRequest<RawRepository[]>(
      `https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=full_name&per_page=100&page=${page}`,
      {},
      token(),
    );
    repos.push(...body.filter(canReadRepository));
    if (body.length < 100) break;
  }
  const unique = new Map<number, Repository>();
  const expectedDistribution = auth.user?.login
    ? distributionRepository(auth.user.login, targetDistributionRepoName(target))
    : null;
  const activeDistribution = targetRecord(target.id).distributionRepo?.fullName || expectedDistribution;
  for (const repo of repos) {
    if (repo.full_name === activeDistribution) continue;
    unique.set(repo.id, repositoryShape(repo));
  }
  state.repositoryCache = [...unique.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
  return state.repositoryCache;
}

export async function selectRepositoryByName(rawFullName: unknown) {
  const state = builderState();
  const record = activeTargetRecord();
  const fullName = normalizeRepository(rawFullName);
  const repo = state.repositoryCache.find((candidate) => candidate.fullName === fullName);
  if (!repo) {
    const error: GitHubError = new Error('Repository is not in the authorized list');
    (error as GitHubError & { code?: string }).code = 'REPOSITORY_NOT_ALLOWED';
    throw error;
  }
  record.selectedRepo = repo;
  record.preparedRelease = null;
  record.currentCandidate = null;
  const { invalidateConfirmation } = await import('./confirmations');
  invalidateConfirmation('Repository selection changed');
  persistState();
  return { repository: publicRepositoryShape(repo) };
}

/** Creates (or adopts) the private source repository the active target's
 *  Develop checkout is pushed to, for users who have not made one themselves. */
export async function createSourceRepository(target: BuilderTarget = activeBuilderTarget()): Promise<Repository> {
  const state = builderState();
  const user = await authenticatedUser();
  const name = target.release.sourceRepoName;
  const fullName = normalizeRepository(`${user.login}/${name}`);
  let response = await githubRequest<RawRepository>(
    `https://api.github.com/repos/${fullName}`,
    { allowStatuses: [404] },
    token(),
  );
  if (response.status === 404) {
    await githubRequest('https://api.github.com/user/repos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        description: `${target.displayName} source synced by Cortex Builder.`,
        private: true,
        auto_init: false,
        has_issues: false,
        has_projects: false,
        has_wiki: false,
      }),
    }, token());
    response = await githubRequest<RawRepository>(`https://api.github.com/repos/${fullName}`, {}, token());
  }
  if (!canPublishRepository(response.body)) {
    throw new Error(`${fullName} does not grant Cortex Builder write access`);
  }
  const repo = repositoryShape(response.body);
  state.repositoryCache = [repo, ...state.repositoryCache.filter((item) => item.fullName !== repo.fullName)];
  return repo;
}

/** The source flow of the target's checkout, or — before there is one — the
 *  flow a new checkout would use. */
export async function targetSourceMode(target: BuilderTarget = activeBuilderTarget()): Promise<SourceMode> {
  const workspace = targetWorkspaceIfReady(target);
  return workspace ? workspaceSourceMode(workspace) : resolveSourceMode(target);
}

/** targetSourceMode without waiting on the network (null: not known yet). */
export function peekTargetSourceMode(target: BuilderTarget = activeBuilderTarget()): SourceMode | null {
  const workspace = targetWorkspaceIfReady(target);
  return workspace ? workspaceSourceMode(workspace) : peekSourceMode(target);
}

const FORK_READY_TIMEOUT_MS = 120_000;
const FORK_POLL_MS = 3_000;

function isForkOf(repo: RawRepository, officialRepo: string): boolean {
  const official = officialRepo.toLowerCase();
  return Boolean(repo.fork) && [repo.parent?.full_name, repo.source?.full_name]
    .some((name) => typeof name === 'string' && name.toLowerCase() === official);
}

/** GitHub creates a fork asynchronously; its git data is readable only once
 *  the copy finished. */
async function waitForFork(fullName: string, branch: string): Promise<RawRepository> {
  const deadline = Date.now() + FORK_READY_TIMEOUT_MS;
  for (;;) {
    const repo = await githubRequest<RawRepository>(`https://api.github.com/repos/${fullName}`, { allowStatuses: [404] }, token());
    if (repo.status === 200) {
      const head = await githubRequest(
        `https://api.github.com/repos/${fullName}/commits/${encodeURIComponent(branch)}`,
        { allowStatuses: [404, 409] },
        token(),
      );
      if (head.status === 200) return repo.body;
    }
    if (Date.now() >= deadline) {
      throw new Error(`GitHub is still creating the fork ${fullName}. Wait a minute, then try again.`);
    }
    await new Promise((resolve) => setTimeout(resolve, FORK_POLL_MS));
  }
}

/** Stars the official repository on the connected account. Best effort: a
 *  token without the starring permission must not block the fork. */
export async function starOfficialRepository(target: BuilderTarget = activeBuilderTarget()): Promise<{ starred: boolean; error?: string }> {
  try {
    await githubRequest(`https://api.github.com/user/starred/${officialRepository(target)}`, {
      method: 'PUT',
      headers: { 'Content-Length': '0' },
    }, token());
    return { starred: true };
  } catch (error) {
    return { starred: false, error: String((error as Error)?.message || error).slice(0, 200) };
  }
}

export class SourceForkError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

/** Fork flow: forks (or adopts an existing fork of) the official repository
 *  as the user's source repository, and stars the official repository unless
 *  the user opted out. Forks of a public repository are always public. */
export async function ensureSourceFork(
  target: BuilderTarget = activeBuilderTarget(),
  { star = true }: { star?: boolean } = {},
): Promise<{ repo: Repository; created: boolean; star: { starred: boolean; error?: string } | null }> {
  const state = builderState();
  const user = await authenticatedUser();
  const official = officialRepository(target);
  let created = false;
  let raw: RawRepository | null = null;
  // The preferred name can already hold the user's private copy from before
  // the source went public; that repository is theirs and is never touched,
  // so the fork takes the fallback name instead.
  const names = [target.release.sourceRepoName, `${target.release.sourceRepoName}-fork`];
  let name: string | null = null;
  for (const candidate of names) {
    const fullName = normalizeRepository(`${user.login}/${candidate}`);
    const existing = await githubRequest<RawRepository>(`https://api.github.com/repos/${fullName}`, { allowStatuses: [404] }, token());
    if (existing.status === 404) {
      name = candidate;
      break;
    }
    if (isForkOf(existing.body, official)) {
      raw = existing.body;
      break;
    }
  }
  if (!raw && !name) {
    throw new SourceForkError(
      `${names.map((candidate) => `${user.login}/${candidate}`).join(' and ')} already exist and are not forks of ${official}. Rename one of them on GitHub (or pick a repository in the list to push there anyway), then try again.`,
      'SOURCE_NAME_TAKEN',
    );
  }
  if (!raw) {
    // GitHub returns the account's existing fork when there already is one
    // (possibly under another name), so this is idempotent.
    const forked = await githubRequest<RawRepository>(`https://api.github.com/repos/${official}/forks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, default_branch_only: true }),
    }, token()).catch((error: GitHubError) => {
      if (error.status === 403 || error.status === 404) {
        throw new SourceForkError(
          `GitHub refused to fork ${official} (${error.message}). The GitHub login needs the "repo" (or "public_repo") scope.`,
          'FORK_REFUSED',
        );
      }
      throw error;
    });
    raw = await waitForFork(forked.body.full_name, target.source.officialBranch);
    created = true;
  }
  if (!canPublishRepository(raw)) {
    throw new SourceForkError(`${raw.full_name} does not grant Cortex Builder write access`, 'FORK_NOT_WRITABLE');
  }
  const repo = repositoryShape(raw);
  state.repositoryCache = [repo, ...state.repositoryCache.filter((item) => item.fullName !== repo.fullName)];
  return { repo, created, star: star ? await starOfficialRepository(target) : null };
}

export async function distributionTagList(target: BuilderTarget = activeBuilderTarget()): Promise<string[]> {
  return withDistributionRepository(async (repo) => {
    const { body } = await githubRequest<{ ref?: string }[]>(
      `https://api.github.com/repos/${repo.fullName}/git/matching-refs/tags/${target.release.tagPrefix}`,
      {},
      token(),
    );
    return [...new Set((body || []).map((entry) => entry.ref?.replace(/^refs\/tags\//, '')).filter(Boolean))] as string[];
  }, target);
}

export async function remoteDefaultCommit(repo: Repository): Promise<string> {
  const { body } = await githubRequest<{ sha: string }>(
    `https://api.github.com/repos/${repo.fullName}/commits/${encodeURIComponent(repo.defaultBranch)}`,
    {},
    token(),
  );
  return body.sha;
}

/** The default branch's head on GitHub, or null when the branch does not exist
 *  (an empty repository answers 409, a missing branch 404). */
export async function remoteBranchHead(repo: Repository, signal?: AbortSignal): Promise<string | null> {
  const response = await githubRequest<{ object?: { sha?: string } }>(
    `https://api.github.com/repos/${repo.fullName}/git/ref/heads/${encodeURIComponent(repo.defaultBranch)}`,
    { allowStatuses: [404, 409], signal },
    token(),
  );
  if (response.status !== 200) return null;
  return response.body?.object?.sha || null;
}

export async function remoteTagCommit(repo: Repository, tag: string): Promise<string | null> {
  const response = await githubRequest<{ object: { type: string; sha: string } }>(
    `https://api.github.com/repos/${repo.fullName}/git/ref/tags/${encodeURIComponent(tag)}`,
    { allowStatuses: [404] },
    token(),
  );
  if (response.status === 404) return null;
  let object = response.body.object;
  if (object.type === 'tag') {
    const annotated = await githubRequest<{ object: { type: string; sha: string } }>(
      `https://api.github.com/repos/${repo.fullName}/git/tags/${object.sha}`,
      {},
      token(),
    );
    object = annotated.body.object;
  }
  return object.sha;
}

export async function releaseSourceMetadata(repo: Repository, tag: string) {
  const response = await githubRequest<{ body?: string; id?: number }>(
    `https://api.github.com/repos/${repo.fullName}/releases/tags/${encodeURIComponent(tag)}`,
    { allowStatuses: [404] },
    token(),
  );
  if (response.status === 404) return null;
  const metadata = parseReleaseSourceMetadata(response.body?.body);
  return {
    sourceRepo: metadata?.sourceRepo || null,
    sourceCommit: metadata?.sourceCommit || null,
    releaseId: response.body?.id || null,
  };
}

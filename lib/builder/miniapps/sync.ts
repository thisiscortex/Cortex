// Sync and preflight of a mini app release: generate the packaging files into the
// app folder (source.ts), create the GitHub repository beside the user's other
// repositories, push, then check that a release of it can be built. Mirrors
// lib/builder/source-sync.ts and the preflight in lib/builder/release.ts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { builderFormerKeys, builderProjectKey, MiniAppError, listMiniAppSources, type MiniAppSource } from '../mini-apps';
import { bumpTag, isBumpKind, type BumpKind } from '../core';
import { authenticatedUser, hasWorkflowScope, resolveAuthToken } from '../auth';
import { githubRequest } from '../http';
import { git } from '../process';
import { resolveBash } from '../../cortex-develop-source';
import { readInstalledApp } from '../../installed-apps/store';
import { withGitDetail } from '../git-errors';
import { SourceSyncError, assertRemoteNotOverwritten, backupRemoteHead } from '../source-sync';
import { createSourceRepository, publicRepositoryShape, remoteBranchHead, remoteTagCommit, repositoryShape } from '../repositories';
import { canPublishRepository } from '../core';
import { addDiskCheck, addMacArchiveToolsCheck, addNotarizationChecks, addRequiredFilesChecks, addSigningIdentityCheck, addToolChecks } from '../preflight-checks';
import { builderState, persistState, targetRecord, bumpRevision, type BuilderTargetRecord, type ReleaseCandidate } from '../store';
import type { BuilderTarget, MacArch } from '../target-types';
import { MINI_APP_KIT_CONFIG, MINI_APP_KIT_TAURI_DIST, detectMiniAppRuntime, type MiniAppKitInput } from './kit';
import { miniAppDisplayName, miniAppKeySlug, miniAppReleaseSlug, miniAppRepoNames } from './naming';
import { prepareMiniAppSource } from './source';
import { MINI_APP_TAG_PREFIX, buildMiniAppTarget, miniAppTargetId } from './target';
import { miniAppWindowsWorkflowState } from './windows-cloud';

/** Builder's own remote in the app's repository, so the user's `origin` is never repointed. */
const REMOTE = 'cortex-release';

export interface MiniAppContext {
  source: MiniAppSource;
  slug: string;
  targetId: string;
  record: BuilderTargetRecord;
  kit: MiniAppKitInput;
}

export interface MiniAppCheck {
  name: string;
  ok: boolean;
  detail: string;
  advisory?: boolean;
}

export interface MiniAppPreflight {
  ok: boolean;
  checks: MiniAppCheck[];
  candidate: ReleaseCandidate;
}

/**
 * Where Builder keeps this app's repository, synced commit and release. Installing
 * and uninstalling rename an app's key: a Builder project keeps its own record
 * once installed, and a record made under an installed key stays reachable.
 */
function recordTargetId(source: MiniAppSource): string {
  const project = source.kind === 'installed' ? builderProjectKey(source.path) : null;
  const keys = [...(project ? [project] : []), source.key, ...builderFormerKeys(source.path)];
  const ids = keys.map((key) => miniAppTargetId(key, miniAppKeySlug({ ...source, key })));
  return ids.find((id) => {
    const record = targetRecord(id);
    return Boolean(record.selectedRepo || record.sourceSync || record.lastPublished);
  }) ?? ids[0];
}

export function miniAppContext(key: unknown): MiniAppContext {
  if (typeof key !== 'string') throw new MiniAppError('Choose a mini app first', 'MINI_APP_NOT_FOUND');
  const source = listMiniAppSources().find((item) => item.key === key);
  if (!source) throw new MiniAppError('Mini app not found', 'MINI_APP_NOT_FOUND');
  if (!source.entry) throw new MiniAppError('The mini app has no HTML entry yet. Build it in the chat first.', 'MINI_APP_ENTRY_MISSING');
  // The record follows the app's identity; the release is named after the app.
  const targetId = recordTargetId(source);
  const productName = miniAppDisplayName(source);
  const slug = miniAppReleaseSlug(source, productName);
  const entry = path.relative(source.path, source.entry).split(path.sep).join('/');
  return {
    source,
    slug,
    targetId,
    record: targetRecord(targetId),
    kit: { slug, productName, entry, icon: source.installedAppId ? readInstalledApp(source.installedAppId)?.icon : undefined, runtime: detectMiniAppRuntime(source.path) },
  };
}

export function targetFor(context: MiniAppContext, version = '0.0.0', macArch: MacArch = 'both'): BuilderTarget {
  return buildMiniAppTarget({ targetId: context.targetId, slug: context.slug, displayName: context.kit.productName, version, macArch, runtime: context.kit.runtime });
}

function workflowScopeMissing(): boolean {
  const auth = builderState().auth;
  return Boolean(auth?.scopes) && !hasWorkflowScope(auth);
}

/** A repository name the signed-in user does not have yet, so a new app never takes over another repository. */
async function freeRepoName(slug: string): Promise<string> {
  const token = (await resolveAuthToken()).accessToken;
  const user = await authenticatedUser();
  for (const name of miniAppRepoNames(slug)) {
    const { status } = await githubRequest(`https://api.github.com/repos/${user.login}/${name}`, { allowStatuses: [404] }, token);
    if (status === 404) return name;
  }
  throw new SourceSyncError(`Every repository name from ${slug} on is taken. Pick an existing repository in the Source step.`, 'REPO_NAME_TAKEN');
}

/** Generates the packaging files, creates the repository when it is new, and pushes. */
export async function syncMiniApp(key: unknown, options: { overwriteRemote?: boolean } = {}): Promise<{ repo: string; commit: string; changed: boolean; private: boolean; backupBranch: string | null }> {
  const context = miniAppContext(key);
  const token = (await resolveAuthToken()).accessToken;
  if (workflowScopeMissing()) {
    throw Object.assign(new Error('GitHub needs the "workflow" permission to publish the Windows installer workflow. Reconnect GitHub with it, then sync again.'), { code: 'GITHUB_WORKFLOW_SCOPE' });
  }
  // A new repository takes the first free name, and names the release after it.
  const newRepoName = context.record.selectedRepo ? null : await freeRepoName(context.slug);
  if (newRepoName && !fs.existsSync(path.join(context.source.path, context.kit.runtime === 'tauri' ? MINI_APP_KIT_TAURI_DIST : MINI_APP_KIT_CONFIG))) {
    context.slug = newRepoName;
    context.kit = { ...context.kit, slug: newRepoName };
  }
  const staged = await prepareMiniAppSource(context.source.path, context.kit);
  const target = targetFor(context);
  let repo = context.record.selectedRepo;
  if (!repo) {
    repo = await createSourceRepository({ ...target, release: { ...target.release, sourceRepoName: newRepoName! } });
    // Remembered before the push, so a retry after a failed one reuses it.
    context.record.selectedRepo = repo;
    context.record.distributionRepo = repo;
    persistState();
  }
  const remote = `https://github.com/${repo.fullName}.git`;
  const remotes = (await git(staged.dir, ['remote'])).stdout.split('\n').map((line) => line.trim());
  await git(staged.dir, remotes.includes(REMOTE) ? ['remote', 'set-url', REMOTE, remote] : ['remote', 'add', REMOTE, remote]);
  // Same guard as Cortex's source sync: GitHub's own commits (another app's source,
  // a README) are replaced only when the user said so, and are kept on a backup branch first.
  let replacedHead: string | null;
  try {
    replacedHead = await assertRemoteNotOverwritten(staged.dir, REMOTE, context.record.sourceSync?.commit ?? null, Boolean(options.overwriteRemote), null, repo.defaultBranch);
  } catch (error) {
    if ((error as { code?: string })?.code !== 'REMOTE_HAS_OTHER_COMMITS') throw error;
    throw Object.assign(new Error(`The GitHub repository ${repo.fullName} already has commits that this app does not, for example another app's source. Pushing would replace them.`), { code: 'REMOTE_HAS_OTHER_COMMITS' });
  }
  const backupBranch = replacedHead && token
    ? await backupRemoteHead(repo.fullName, replacedHead, token).catch((error) => {
      throw new SourceSyncError(`Builder could not save GitHub's current history to a backup branch, so nothing was replaced: ${String((error as Error)?.message || error).slice(0, 200)}`, 'BACKUP_FAILED');
    })
    : null;
  try {
    await git(staged.dir, ['push', '--force', REMOTE, `HEAD:refs/heads/${repo.defaultBranch}`]);
  } catch (error) {
    throw withGitDetail(error);
  }
  context.record.selectedRepo = repo;
  context.record.distributionRepo = repo;
  context.record.sourceSync = { repository: repo.fullName, commit: staged.commit };
  persistState();
  bumpRevision();
  return { repo: repo.fullName, commit: staged.commit, changed: staged.changed, private: repo.private, backupBranch };
}

/** What the app folder holds that the last sync did not push. */
export async function miniAppLocalState(key: unknown): Promise<{ head: string | null; dirtyFiles: number }> {
  const none = { head: null, dirtyFiles: 0 };
  try {
    const { record, source } = miniAppContext(key);
    if (!record.sourceSync || !fs.existsSync(path.join(source.path, '.git'))) return none;
    const head = (await git(source.path, ['rev-parse', 'HEAD'])).stdout.trim();
    const status = (await git(source.path, ['status', '--porcelain'])).stdout;
    return { head, dirtyFiles: status.split('\n').filter(Boolean).length };
  } catch {
    // An app that cannot be read has its own error in the steps that need it.
    return none;
  }
}

async function remoteTags(repo: string): Promise<string[]> {
  const token = (await resolveAuthToken()).accessToken;
  const { body } = await githubRequest<{ ref?: string }[]>(
    `https://api.github.com/repos/${repo}/git/matching-refs/tags/${MINI_APP_TAG_PREFIX}`,
    { allowStatuses: [404] },
    token,
  );
  return (Array.isArray(body) ? body : []).map((entry) => entry.ref?.replace(/^refs\/tags\//, '') ?? '').filter(Boolean);
}

/** Everything a release needs, checked before anything is built. */
export interface MiniAppReleaseOptions {
  buildWindows: boolean;
  kind: BumpKind;
  /** Developer ID signing and notarization of the macOS app. */
  signed: boolean;
  macArch: MacArch;
  /** Also publish the Cortex App Store package (store/package.ts). */
  storePackage?: boolean;
}

export const DEFAULT_RELEASE_OPTIONS: MiniAppReleaseOptions = { buildWindows: false, kind: 'patch', signed: false, macArch: 'both' };

export async function preflightMiniApp(key: unknown, options: MiniAppReleaseOptions): Promise<MiniAppPreflight & { context: MiniAppContext }> {
  const { buildWindows, kind, signed, macArch } = options;
  if (!isBumpKind(kind)) throw new Error('Invalid version bump');
  const context = miniAppContext(key);
  const { record } = context;
  if (record.selectedRepo) await refreshMiniAppRepo(record, record.selectedRepo.fullName).catch(() => undefined);
  const checks: MiniAppCheck[] = [];
  const add = (name: string, ok: boolean, detail: string, advisory = false) => checks.push({ name, ok, detail, advisory });
  const target = targetFor(context, '0.0.0', macArch);
  const folder = context.source.path;
  const repo = record.selectedRepo;
  const windows = process.platform === 'win32';
  if (windows) {
    add('Windows x64', process.arch === 'x64', `${os.release()} ${process.arch}; local installer: .exe. macOS DMG requires a Mac or macOS runner.`);
    add('Git Bash', Boolean(resolveBash()), 'Git for Windows bash.exe runs the trusted release driver.');
    add('Windows release options', !signed && !options.storePackage, 'Apple signing and the macOS App Store package require a Mac. Turn those options off for a Windows release.');
  } else {
    add('macOS', process.platform === 'darwin', process.platform === 'darwin' ? `${process.platform} ${os.release()}` : 'The macOS installer is built on a Mac.');
  }
  addToolChecks(add, target);
  if (!windows) addMacArchiveToolsCheck(add, ['/usr/bin/ditto', '/usr/bin/hdiutil', '/usr/bin/codesign']);
  add('Synced to GitHub', Boolean(repo && record.sourceSync), repo?.fullName ?? 'Sync the source first (step 3).');

  let candidate: ReleaseCandidate = { repo: repo?.fullName ?? '', publishRepo: repo?.fullName ?? '', private: Boolean(repo?.private), defaultBranch: repo?.defaultBranch ?? 'main', latestTag: null, tag: `${MINI_APP_TAG_PREFIX}1.0.0`, commit: '', kind };
  if (repo && record.sourceSync && fs.existsSync(path.join(folder, '.git'))) {
    const head = (await git(folder, ['rev-parse', 'HEAD'])).stdout.trim();
    const remoteHead = await remoteBranchHead(repo);
    const tags = await remoteTags(repo.fullName);
    const tag = bumpTag(tags, kind, MINI_APP_TAG_PREFIX);
    candidate = { ...candidate, commit: head, tag, latestTag: tags.sort().at(-1) ?? null };
    add('Source pushed', remoteHead === head, remoteHead === head ? `${repo.defaultBranch}@${head.slice(0, 7)}` : 'GitHub has a different commit. Sync the source again.');
    const edited = (await git(folder, ['status', '--porcelain'])).stdout.trim();
    add('Local changes synced', !edited, edited ? 'The app folder has changes that are not synced. This release would not include them.' : 'Nothing to sync.', true);
    const existing = await remoteTagCommit(repo, tag);
    add('Release tag available', !existing, existing ? `${tag} already exists in ${repo.fullName}` : `${repo.fullName}@${tag}`);
    addRequiredFilesChecks(add, folder, target.preflight.requiredFiles);
    addDiskCheck(add, folder, target.preflight.minFreeKb);
  }
  if (options.storePackage) {
    add('Public repository for the App Store', Boolean(repo && !repo.private), repo && !repo.private ? repo.fullName : 'The store downloads the app anonymously. Make the repository public on GitHub, then check again.');
  }
  if (signed && !windows) {
    addSigningIdentityCheck(add);
    addNotarizationChecks(add);
  }
  if (buildWindows && !windows) {
    const workflow = repo
      ? await miniAppWindowsWorkflowState(repo.fullName).catch((error: Error) => ({ ok: false, detail: error.message.slice(0, 200) }))
      : { ok: false, detail: 'Sync the source first.' };
    add('Windows installer on GitHub Actions', workflow.ok, workflow.detail);
    add('GitHub "workflow" permission', !workflowScopeMissing(), 'Needed to push the Windows workflow.');
  }
  const ok = checks.filter((check) => !check.advisory).every((check) => check.ok);
  return { ok, checks, candidate, context };
}

/** The version a release of `kind` would publish, without any of the checks. Null until the source is synced. */
export async function miniAppCandidate(key: unknown, kind: BumpKind): Promise<ReleaseCandidate | null> {
  if (!isBumpKind(kind)) throw new Error('Invalid version bump');
  const { record, source } = miniAppContext(key);
  const repo = record.selectedRepo;
  if (!repo || !record.sourceSync || !fs.existsSync(path.join(source.path, '.git'))) return null;
  const tags = await remoteTags(repo.fullName);
  const commit = (await git(source.path, ['rev-parse', 'HEAD'])).stdout.trim();
  return {
    repo: repo.fullName,
    publishRepo: repo.fullName,
    private: repo.private,
    defaultBranch: repo.defaultBranch,
    latestTag: [...tags].sort().at(-1) ?? null,
    tag: bumpTag(tags, kind, MINI_APP_TAG_PREFIX),
    commit,
    kind,
  };
}

/** The repositories the user can push to: the choices of the Source step. */
export async function listMiniAppRepos() {
  const token = (await resolveAuthToken()).accessToken;
  const repos: ReturnType<typeof repositoryShape>[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const { body } = await githubRequest<Parameters<typeof repositoryShape>[0][]>(
      `https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=full_name&per_page=100&page=${page}`,
      {},
      token,
    );
    repos.push(...body.filter((repo) => canPublishRepository(repo)).map(repositoryShape));
    if (body.length < 100) break;
  }
  return { repositories: repos.map(publicRepositoryShape), selected: null as string | null };
}

/** Reads the repository from GitHub again: its visibility decides the install command and can change after it was chosen. */
export async function refreshMiniAppRepo(record: BuilderTargetRecord, fullName: string): Promise<void> {
  const token = (await resolveAuthToken()).accessToken;
  const { body } = await githubRequest<Parameters<typeof repositoryShape>[0]>(`https://api.github.com/repos/${fullName}`, {}, token);
  record.selectedRepo = repositoryShape(body);
  record.distributionRepo = record.selectedRepo;
}

/** Picks the repository the mini app is pushed to; null means a new private one, made on the first sync. */
export async function selectMiniAppRepo(key: unknown, fullName: unknown): Promise<{ repo: string | null }> {
  const { record } = miniAppContext(key);
  if (fullName === null || fullName === undefined) {
    record.selectedRepo = null;
    record.distributionRepo = null;
    record.sourceSync = null;
  } else {
    if (typeof fullName !== 'string') throw new Error('Invalid repository');
    const { repositories } = await listMiniAppRepos();
    const found = repositories.find((repo) => repo?.fullName === fullName);
    if (!found) throw new Error('Repository is not in the authorized list');
    const changed = record.selectedRepo?.fullName !== fullName;
    await refreshMiniAppRepo(record, fullName);
    if (changed) record.sourceSync = null;
  }
  persistState();
  bumpRevision();
  return { repo: record.selectedRepo?.fullName ?? null };
}

// Publishing the active target's Develop checkout to the user's own GitHub
// repository.
//
// This is the only path by which code leaves the machine: it force-pushes the
// working copy with Builder's GitHub credential. The system prompt in
// lib/cortex-builder-mcp.ts names it as the one way out precisely because an
// agent with shell access would otherwise `git push` with whatever credential
// the machine happens to have, landing the work on some other remote.

import fs from 'fs';
import path from 'path';
import { git as rawGit, type RunOptions, type RunResult } from './process';
import { redact } from './core';
import { githubRequest } from './http';
import { withGitDetail } from './git-errors';
import { builderState, persistState, activeTargetRecord } from './store';
import { activeBuilderTarget, requireDevelopWorkspace } from './workspace';
import { resolveAuthToken } from './auth';
import { createSourceRepository, ensureSourceFork } from './repositories';
import { workspaceSourceMode } from './source-mode';
import { removeUpstreamGitHooks } from '../cortex-develop-source';
import { proposeRelease } from './release';
import { CI_WORKFLOWS, workflowSyncEnabled, CiError, assertWorkflowsAllowed, explainWorkflowPushRejection, prepareCiWorkflows, checkCiOnGithub } from './ci';
import { assertNoPendingUpstreamMerge, fetchUpstream, upstreamSyncWarning } from './upstream';
import type { BuilderTarget } from './target-types';

// A half-finished merge or rebase leaves conflict markers in the working tree.
// `git add -A` would stage them as if they were resolved and the sync would
// force-push source that cannot compile, so refuse before touching the index.
const UNFINISHED_MERGE_FILES = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];

export async function assertMergeFinished(workspace: string): Promise<void> {
  const gitDir = path.resolve(workspace, (await git(workspace, ['rev-parse', '--git-dir'])).stdout.trim());
  const unfinished = UNFINISHED_MERGE_FILES.find((entry) => fs.existsSync(path.join(gitDir, entry)));
  if (unfinished) {
    throw new Error(`The source has an unfinished merge or rebase. Finish it, or abort it, in ${workspace}, then sync again.`);
  }
}

// Markers can also arrive already committed — from an earlier sync, or from
// outside Cortex. The push is the last point where they can still be stopped.
export async function assertNoConflictMarkers(workspace: string): Promise<void> {
  const listed = await git(workspace, ['grep', '-I', '-l', '-e', '^<<<<<<< ', '-e', '^>>>>>>> ', 'HEAD'])
    .catch((error: { code?: number | null }) => {
      if (error.code === 1) return { stdout: '' };
      throw error;
    });
  const files = listed.stdout.split('\n').map((line) => line.replace(/^HEAD:/, '').trim()).filter(Boolean);
  if (files.length) {
    const shown = files.slice(0, 3).join(', ');
    throw new Error(`The source still contains merge conflict markers in ${shown}${files.length > 3 ? ` and ${files.length - 3} more file(s)` : ''}. Resolve them in ${workspace}, then sync again.`);
  }
}

/**
 * The push is a force-push, so anything on the remote that the local source does
 * not contain would be erased. Allow it only when the remote is what Builder
 * last pushed, is already part of the local history, or the caller said so.
 */
export async function assertRemoteNotOverwritten(
  workspace: string,
  remote: string,
  lastSynced: string | null,
  overwriteRemote: boolean,
  forkOf: BuilderTarget | null = null,
  branch = 'main',
): Promise<string | null> {
  const listed = (await git(workspace, ['ls-remote', remote, `refs/heads/${branch}`])).stdout.trim();
  const remoteHead = listed.split(/\s+/)[0] || '';
  if (!remoteHead || remoteHead === lastSynced) return null;
  const known = await git(workspace, ['cat-file', '-e', `${remoteHead}^{commit}`]).then(() => true, () => false);
  if (known && await git(workspace, ['merge-base', '--is-ancestor', remoteHead, 'HEAD']).then(() => true, () => false)) return null;
  // A fork starts at the official branch as it was when GitHub copied it,
  // which can be newer than this checkout. Commits that are all upstream's
  // are not the user's work: rewinding them loses nothing (and needs no backup).
  if (forkOf && await isUpstreamOnly(workspace, remote, remoteHead, forkOf)) return null;
  // GitHub holds commits this source lacks: the caller may erase them only
  // when asked to, and then they are backed up first.
  if (overwriteRemote) return remoteHead;
  throw new SourceSyncError(
    `The GitHub repository already has commits that this source does not (${remoteHead.slice(0, 12)}${lastSynced ? `, Builder last pushed ${lastSynced.slice(0, 12)}` : ''}). Syncing would erase them. If that is intended — for example the repository only holds an auto-created README — ask the user, and only with their approval call request_source_sync again with overwriteRemote true (Builder keeps GitHub's current history on a builder-backup/<date> branch first).`,
    'REMOTE_HAS_OTHER_COMMITS',
  );
}

/** Another git process (Cortex's own git panel, an editor, a status poll) can
 *  hold the index lock for a moment while this sync stages or commits. */
function isIndexLockError(error: unknown): boolean {
  return /index\.lock/.test(String((error as { stderr?: string })?.stderr || ''));
}

const LOCK_RETRIES = 4;
const LOCK_RETRY_MS = 400;

/** Every git call in the sync: a failure carries git's own reason, and a
 *  briefly held index lock is waited out instead of failing the sync. */
async function git(repoDir: string, args: string[], options?: RunOptions): Promise<RunResult> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await rawGit(repoDir, args, options);
    } catch (error) {
      if (attempt < LOCK_RETRIES && isIndexLockError(error)) {
        await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS * (attempt + 1)));
        continue;
      }
      throw withGitDetail(error);
    }
  }
}

function backupBranchName(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `builder-backup/${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
}

/**
 * Replacing GitHub's history must not lose it: before the force-push, keep the
 * commit GitHub's main points at under a backup branch. GitHub creates the ref
 * from its own copy of the commit, so nothing has to be downloaded first.
 */
export async function backupRemoteHead(repository: string, commit: string, token: string): Promise<string> {
  const branch = backupBranchName();
  await githubRequest(`https://api.github.com/repos/${repository}/git/refs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit }),
  }, token);
  return branch;
}

async function isUpstreamOnly(workspace: string, remote: string, remoteHead: string, target: BuilderTarget): Promise<boolean> {
  try {
    await git(workspace, ['fetch', '--no-tags', remote, '+refs/heads/main:refs/cortex-builder/fork-head']);
    const upstream = await fetchUpstream(target, workspace);
    return await git(workspace, ['merge-base', '--is-ancestor', remoteHead, upstream]).then(() => true, () => false);
  } catch {
    return false;
  }
}

export class SourceSyncError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export async function syncDevelopSource(options: { overwriteRemote?: boolean } = {}) {
  const state = builderState();
  const target = activeBuilderTarget();
  const record = activeTargetRecord();
  if (state.activeJob) throw new Error('Wait for the active release job to finish');
  const workspace = requireDevelopWorkspace();
  const forkMode = workspaceSourceMode(workspace) === 'fork';
  let fork: Awaited<ReturnType<typeof ensureSourceFork>> | null = null;
  if (!record.selectedRepo) {
    if (forkMode) {
      fork = await ensureSourceFork(target);
      record.selectedRepo = fork.repo;
    } else {
      record.selectedRepo = await createSourceRepository(target);
    }
  }
  const auth = await resolveAuthToken();
  // Checkouts installed earlier, or reinstalled by hand, still carry the hooks.
  await removeUpstreamGitHooks(workspace);
  await assertMergeFinished(workspace);
  await assertNoPendingUpstreamMerge(workspace, target);
  // Builder's release workflows travel with the source, so the user can build on
  // GitHub without any extra setup. They are committed apart from the user's
  // own changes: a credential that may not push workflows then only costs the
  // workflows, not the whole sync.
  const withCi = workflowSyncEnabled() && target.id === 'cortex';
  const ciPrepared = withCi ? prepareCiWorkflows(target) : null;
  const user = state.auth?.user;
  // A global commit.gpgsign would make every Builder commit wait on (or fail
  // in) a signing agent the sync cannot answer.
  const author = ['-c', `user.name=${user?.name || user?.login || 'Cortex Builder'}`, '-c', `user.email=${user?.login || 'cortex-builder'}@users.noreply.github.com`, '-c', 'commit.gpgsign=false'];
  const staged = async () => !(await git(workspace, ['diff', '--cached', '--quiet']).then(() => true, () => false));
  if ((await git(workspace, ['status', '--porcelain'])).stdout.trim()) {
    await git(workspace, ['add', '-A', '--', '.', ':(exclude).github/workflows']);
    if (await staged()) await git(workspace, [...author, 'commit', '-m', `Sync ${target.displayName} source from Builder`]);
  }
  let workflowsCommitted = false;
  if (withCi && (await git(workspace, ['status', '--porcelain', '--', '.github/workflows'])).stdout.trim()) {
    await git(workspace, ['add', '-A', '--', '.github/workflows']);
    if (await staged()) {
      await git(workspace, [...author, 'commit', '-m', 'Add Builder release workflows']);
      workflowsCommitted = true;
    }
  }
  const remote = `cortex-builder-sync-${target.id}`;
  try {
    await git(workspace, ['remote', 'remove', remote]);
  } catch {
    /* the remote did not exist */
  }
  await git(workspace, ['remote', 'add', remote, record.selectedRepo.cloneUrl]);
  await assertNoConflictMarkers(workspace);
  if (!withCi) assertWorkflowsAllowed(workspace);
  const replacedHead = await assertRemoteNotOverwritten(workspace, remote, record.sourceSync?.commit || null, Boolean(options.overwriteRemote), forkMode ? target : null);
  const backupBranch = replacedHead
    ? await backupRemoteHead(record.selectedRepo.fullName, replacedHead, auth.accessToken).catch((error) => {
      throw new SourceSyncError(
        `Builder could not save GitHub's current history to a backup branch, so nothing was replaced: ${redact(String((error as Error)?.message || error), [auth.accessToken]).slice(0, 200)}`,
        'BACKUP_FAILED',
      );
    })
    : null;
  // The Develop checkout is the source of truth: the install resets its history
  // precisely so it can become the user's own project. Merging the destination
  // back in only produces conflicts against history the reset already replaced,
  // so the local tree is published exactly as it stands.
  let workflows: Record<string, unknown> | null = withCi
    ? { included: CI_WORKFLOWS.map((workflow) => workflow.file), removed: ciPrepared?.removed || [], pushed: true }
    : null;
  try {
    await rawGit(workspace, ['push', '--force', remote, 'HEAD:refs/heads/main']);
  } catch (error) {
    const refused = explainWorkflowPushRejection(error, state.auth?.kind);
    if (!refused) throw withGitDetail(error);
    if (!workflowsCommitted) throw refused;
    // Push the source without the workflows commit and say what is missing.
    await git(workspace, ['reset', '--hard', 'HEAD~1']);
    try {
      await rawGit(workspace, ['push', '--force', remote, 'HEAD:refs/heads/main']);
    } catch (second) {
      throw explainWorkflowPushRejection(second, state.auth?.kind) || withGitDetail(second);
    }
    workflows = { included: [], pushed: false, code: (refused as CiError).code, reason: refused.message };
  }
  if (workflows?.pushed) {
    // The push only proves the files landed; GitHub still has to accept them
    // as runnable workflows for the Windows build Builder starts after a publish.
    workflows.github = await checkCiOnGithub(auth.accessToken, record.selectedRepo.fullName).catch((error) => ({
      actionsEnabled: null,
      workflows: [],
      ready: false,
      problems: [`Builder could not read the repository's workflows: ${redact(String((error as Error)?.message || error), [auth.accessToken]).slice(0, 200)}`],
    }));
  }
  record.sourceSync = {
    repository: record.selectedRepo.fullName,
    commit: (await git(workspace, ['rev-parse', 'HEAD'])).stdout.trim(),
  };
  persistState();
  const candidate = await proposeRelease('patch', target);
  return {
    ...record.sourceSync,
    candidate,
    workflows,
    backupBranch,
    upstream: await upstreamSyncWarning(target, workspace),
    ...(fork ? { fork: { created: fork.created } } : {}),
  };
}

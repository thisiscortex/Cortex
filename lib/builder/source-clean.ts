// Destructive reset of a Builder target's user-owned Develop checkout.
//
// The target is deliberately fixed: no caller may supply a path, repository,
// remote, ref, or command — only a Builder target id, resolved against the
// compiled-in registry (see lib/builder/targets.ts). A short-lived MCP
// confirmation is required before the checkout is reset to that target's own
// official upstream repository and branch.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  customizeTargetAppIdentity,
  envOverride,
  installTargetDependencies,
  prepareForkCheckout,
  resetTargetWorkspaceHistory,
} from '../cortex-develop-source';
import { officialCloneUrl, officialRepository, resolveSourceMode, UPSTREAM_STATE_FILE, workspaceSourceMode, writeInitialUpstreamState } from './source-mode';
import type { BuilderTarget } from './target-types';
import { requestGitHubSourceCredential } from '../appstore-subscription';
import { STATE_DIR } from '../paths';
import { invalidateConfirmation } from './confirmations';
import { stopElectronDevelopRunAndWait } from './develop-run';
import { childEnv, git } from './process';
import {
  activeTargetRecord,
  builderState,
  bumpRevision,
  persistState,
  type SourceCleanConfirmation,
} from './store';
import { activeBuilderTarget, developWorkspaceState, requireDevelopWorkspace } from './workspace';

const SOURCE_CLEAN_CONFIRMATION_TTL_MS = 5 * 60_000;

function publicSourceCleanConfirmation(
  value: SourceCleanConfirmation | null = builderState().sourceCleanConfirmation,
) {
  if (!value) return null;
  return {
    id: value.id,
    targetId: value.targetId,
    status: value.status,
    summary: value.summary,
    workspace: value.workspace,
    repository: value.repository,
    branch: value.branch,
    currentCommit: value.currentCommit,
    dirtyFiles: value.dirtyFiles,
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
    completedCommit: value.completedCommit || null,
    error: value.error || null,
  };
}

function scheduleExpiry(id: string): void {
  const state = builderState();
  if (state.sourceCleanConfirmationTimer) clearTimeout(state.sourceCleanConfirmationTimer);
  state.sourceCleanConfirmationTimer = setTimeout(() => {
    const pending = builderState().sourceCleanConfirmation;
    if (pending?.id !== id || pending.status !== 'pending') return;
    pending.status = 'expired';
    bumpRevision();
  }, SOURCE_CLEAN_CONFIRMATION_TTL_MS);
  state.sourceCleanConfirmationTimer.unref?.();
}

/** Cortex keeps its settings and sessions in STATE_DIR. When an earlier
 *  install pointed that inside the Develop source, Reset's `git clean -ffdx`
 *  would delete them (and Builder itself, whose install flag is a setting). */
function assertStateOutsideWorkspace(workspace: string): void {
  const real = (dir: string) => { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } };
  const relative = path.relative(real(workspace), real(STATE_DIR));
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
    const error = new Error(`Cortex keeps its settings and sessions inside this source (${STATE_DIR}), so a reset would delete them. Set CORTEX_PROJECT_DIR in ~/.cortex-ai-sessions.env back to Cortex's own data folder and restart Cortex, then reset.`) as Error & { code?: string };
    error.code = 'STATE_INSIDE_SOURCE';
    throw error;
  }
}

export async function requestSourceClean(target: BuilderTarget = activeBuilderTarget()) {
  const state = builderState();
  if (state.activeJob) throw new Error('Wait for the active release job to finish before cleaning the source');
  const workspace = await developWorkspaceState(target);
  if (!workspace.ready || !workspace.commit) {
    throw new Error(workspace.error || 'The source workspace is not ready');
  }
  assertStateOutsideWorkspace(workspace.path);
  if (state.sourceCleanConfirmationTimer) clearTimeout(state.sourceCleanConfirmationTimer);
  const value: SourceCleanConfirmation = {
    id: crypto.randomUUID(),
    targetId: target.id,
    status: 'pending',
    summary: `Reset ${workspace.path} from ${officialRepository(target)}@${target.source.officialBranch}, permanently discard all local commits and files, then recreate the development identity and ${workspaceSourceMode(workspace.path) === 'fork' ? 'a Cortex Builder identity commit on top of the official history' : 'commit the official source on top of the existing history (so the next sync does not replace GitHub history)'}?`,
    workspace: workspace.path,
    repository: officialRepository(target),
    branch: target.source.officialBranch,
    currentCommit: workspace.commit,
    dirtyFiles: workspace.dirtyFiles,
    createdAt: Date.now(),
    expiresAt: Date.now() + SOURCE_CLEAN_CONFIRMATION_TTL_MS,
  };
  state.sourceCleanConfirmation = value;
  scheduleExpiry(value.id);
  bumpRevision();
  return publicSourceCleanConfirmation(value);
}

const BUILDER_AUTHOR = [
  '-c', 'user.name=Cortex Builder',
  '-c', 'user.email=cortex-builder@users.noreply.github.com',
  '-c', 'commit.gpgsign=false',
];

/** Where a failed reset puts the source back: the branch head and the
 *  upstream state file as they were before anything was touched. */
async function rollbackPoint(workspace: string, env: NodeJS.ProcessEnv, branch: string) {
  const head = (await git(workspace, ['rev-parse', 'HEAD^{commit}'], { env })).stdout.trim();
  const stateFile = path.join(workspace, '.git', UPSTREAM_STATE_FILE);
  const state = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
  return {
    head,
    restore: async () => {
      await git(workspace, ['checkout', '-f', '-B', branch, head], { env });
      await git(workspace, ['reset', '--hard', head], { env });
      if (state) fs.writeFileSync(stateFile, state, { mode: 0o600 });
    },
  };
}

/** Commits the official tree (with the development identity) on top of the
 *  source's own history. Nothing to commit means it already matched. */
async function commitResetOnTop(target: BuilderTarget, workspace: string, env: NodeJS.ProcessEnv, officialCommit: string) {
  await git(workspace, ['add', '-A'], { env });
  const staged = (await git(workspace, ['status', '--porcelain'], { env })).stdout.trim();
  if (!staged) return;
  await git(workspace, [
    ...BUILDER_AUTHOR,
    'commit', '-q', '-m', `Reset to the official ${target.displayName} source (${officialCommit.slice(0, 7)})`,
  ], { env });
}

async function resetSourceToOfficialMain(target: BuilderTarget) {
  const state = builderState();
  if (state.activeJob) throw new Error('Wait for the active release job to finish before cleaning the source');
  await stopElectronDevelopRunAndWait();
  const workspace = requireDevelopWorkspace(target);
  assertStateOutsideWorkspace(workspace);
  const credentialAppId = envOverride(target.source.credentialAppIdEnvVar) || target.source.credentialAppId;
  const repositoryUrl = officialCloneUrl(target);
  // Starting over follows whichever flow a new install would use now.
  const previousMode = workspaceSourceMode(workspace);
  const mode = await resolveSourceMode(target);
  const credentialToken = mode === 'fork' ? '' : (await requestGitHubSourceCredential(credentialAppId)).token;
  const env = childEnv(credentialToken);
  const temporaryRemote = `cortex-official-clean-${target.id}`;
  let temporaryRemoteExists = false;
  try {
    await git(workspace, ['remote', 'remove', temporaryRemote], { env }).catch(() => undefined);
    await git(workspace, ['remote', 'add', temporaryRemote, repositoryUrl], { env });
    temporaryRemoteExists = true;
    await git(workspace, [
      'fetch', '--prune', temporaryRemote,
      `+refs/heads/${target.source.officialBranch}:refs/remotes/${temporaryRemote}/${target.source.officialBranch}`,
    ], { env });
    const targetCommit = (await git(workspace, ['rev-parse', `${temporaryRemote}/${target.source.officialBranch}^{commit}`], { env })).stdout.trim();
    if (!/^[a-f0-9]{40}$/i.test(targetCommit)) throw new Error(`GitHub returned an invalid ${target.source.officialBranch} commit`);

    // Clear any interrupted operation before replacing the branch and tree.
    for (const abortArgs of [
      ['rebase', '--abort'],
      ['merge', '--abort'],
      ['cherry-pick', '--abort'],
      ['revert', '--abort'],
    ]) {
      await git(workspace, abortArgs, { env }).catch(() => undefined);
    }
    await git(workspace, ['reset', '--hard'], { env });
    // A private source keeps its history: the official tree lands as one new
    // commit on top, so the next sync fast-forwards GitHub instead of needing
    // its history replaced. A fork, or a switch between the two kinds, still
    // starts over as a fresh install would.
    const keepHistory = mode === 'private' && previousMode === 'private';
    const rollback = await rollbackPoint(workspace, env, target.source.officialBranch);
    try {
      if (keepHistory) {
        await git(workspace, ['checkout', '-f', '-B', target.source.officialBranch, rollback.head], { env });
        await git(workspace, ['read-tree', '-u', '--reset', targetCommit], { env });
      } else {
        await git(workspace, ['checkout', '-B', target.source.officialBranch, targetCommit], { env });
        await git(workspace, ['reset', '--hard', targetCommit], { env });
      }
      try {
        await git(workspace, ['clean', '-ffdx'], { env });
      } catch (error) {
        const detail = String((error as { stderr?: string })?.stderr || '').trim();
        throw new Error(`Could not remove generated source files. Stop any development app launched outside Builder and retry.${detail ? ` ${detail}` : ''}`);
      }

      // Repeat the exact post-clone preparation. The official checkout is only
      // an input: the resulting Develop workspace gets its collision-safe app
      // identity, then either the reset commit on top of its own history or a
      // fresh history authored by Cortex Builder.
      customizeTargetAppIdentity(target, workspace);
      if (keepHistory) {
        await git(workspace, ['remote', 'remove', temporaryRemote], { env }).catch(() => undefined);
        temporaryRemoteExists = false;
        await commitResetOnTop(target, workspace, env, targetCommit);
        writeInitialUpstreamState(workspace, targetCommit, target.source.officialBranch, 'private');
      } else if (mode === 'fork') {
        await git(workspace, ['remote', 'remove', temporaryRemote], { env }).catch(() => undefined);
        temporaryRemoteExists = false;
        await prepareForkCheckout(target, workspace, targetCommit);
      } else {
        await resetTargetWorkspaceHistory(target, workspace, targetCommit);
      }
    } catch (error) {
      // Never leave a half-reset source (the official history checked out but
      // not yet turned into the source's own): put the branch back.
      await rollback.restore().catch((restoreError) => {
        console.error('[builder] source reset rollback failed', { workspace, error: String(restoreError) });
      });
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Reset to the official source failed and was undone: the source is back at ${rollback.head.slice(0, 7)}. ${message}`);
    }
    temporaryRemoteExists = false;
    const commit = (await git(workspace, ['rev-parse', 'HEAD'])).stdout.trim();

    const record = activeTargetRecord();
    // A private repository cannot receive a fork's history (and vice versa):
    // the user picks or creates the right kind again in step 2.
    if (mode !== previousMode) record.selectedRepo = null;
    // Kept history still contains what GitHub last received, so the sync
    // state stays meaningful; a fresh history starts from nothing.
    const syncedStillAncestor = keepHistory && record.sourceSync
      ? await git(workspace, ['merge-base', '--is-ancestor', record.sourceSync.commit, commit]).then(() => true, () => false)
      : false;
    if (!syncedStillAncestor) record.sourceSync = null;
    record.currentCandidate = null;
    record.preparedRelease = null;
    invalidateConfirmation(`${target.displayName} source was reset to the official ${target.source.officialBranch} branch`);
    persistState();
    bumpRevision();
    await installTargetDependencies(target);
    return {
      workspace,
      repository: officialRepository(target),
      branch: target.source.officialBranch,
      commit,
      officialCommit: targetCommit,
      appId: target.identity?.bundleId ?? null,
      productName: target.identity?.productName ?? null,
      author: 'Cortex Builder <cortex-builder@users.noreply.github.com>',
      historyKept: keepHistory,
      remote: null,
      sourceMode: mode,
      clean: true,
    };
  } finally {
    if (temporaryRemoteExists) {
      await git(workspace, ['remote', 'remove', temporaryRemote], { env }).catch(() => undefined);
    }
  }
}

export async function decideSourceClean(id: unknown, decision: unknown) {
  const state = builderState();
  const pending = state.sourceCleanConfirmation;
  if (!pending || pending.id !== id) throw new Error('Source clean confirmation is no longer available');
  if (pending.status !== 'pending' || Date.now() >= pending.expiresAt) {
    pending.status = 'expired';
    bumpRevision();
    throw new Error('Source clean confirmation has expired');
  }
  if (state.sourceCleanConfirmationTimer) clearTimeout(state.sourceCleanConfirmationTimer);
  state.sourceCleanConfirmationTimer = null;
  if (decision !== 'confirm') {
    pending.status = 'denied';
    bumpRevision();
    return { confirmation: publicSourceCleanConfirmation(pending), result: null };
  }

  pending.status = 'confirming';
  bumpRevision();
  try {
    const { requireBuilderTarget } = await import('./targets');
    const target = requireBuilderTarget(pending.targetId);
    const result = await resetSourceToOfficialMain(target);
    pending.status = 'completed';
    pending.completedCommit = result.commit;
    bumpRevision();
    return { confirmation: publicSourceCleanConfirmation(pending), result };
  } catch (error) {
    pending.status = 'error';
    pending.error = String((error as Error)?.message || 'Could not clean the source').slice(0, 500);
    bumpRevision();
    throw error;
  }
}

export { publicSourceCleanConfirmation };

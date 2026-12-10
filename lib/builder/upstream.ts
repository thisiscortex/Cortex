// Bringing the target's official upstream changes into the user's own source.
//
// A Develop checkout is cut from upstream once and its history is then squashed
// into a single Builder-authored commit (see resetTargetWorkspaceHistory), so
// git has no common ancestor to merge from. Builder remembers the upstream
// commit the checkout was cut from (inside .git, never pushed) and performs the
// three-way merge itself against that base. The result is one ordinary commit
// on the user's history; upstream's own history is never pulled into their
// repository.
//
// A fork checkout (see source-mode.ts) keeps upstream history instead: its
// base is git's own merge-base and the merge commit records upstream as its
// second parent, so the user's GitHub fork shows it contains upstream.
//
// The upstream repository and branch are the compiled-in ones of the target
// (see lib/builder/targets.ts). Callers supply nothing but the action.

import fs from 'fs';
import path from 'path';
import {
  UPSTREAM_STATE_FILE,
  envOverride,
  installTargetDependencies,
} from '../cortex-develop-source';
import { requestGitHubSourceCredential } from '../appstore-subscription';
import { childEnv, git } from './process';
import { builderState } from './store';
import { officialCloneUrl, officialRepository, type SourceMode } from './source-mode';
import { activeBuilderTarget, requireDevelopWorkspace } from './workspace';
import type { BuilderTarget } from './target-types';

export class UpstreamError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

interface PendingMerge {
  upstream: string;
  conflicts: string[];
  startedAt: number;
}

interface UpstreamState {
  base: string | null;
  branch: string;
  pending: PendingMerge | null;
  /** Fork checkouts share upstream history; private ones were squashed. */
  mode: SourceMode;
}

const hasMarkers = (text: string) => /^<{7} /m.test(text) && /^>{7} /m.test(text);
const MAX_LISTED = 40;

async function stateFile(workspace: string): Promise<string> {
  const gitDir = (await git(workspace, ['rev-parse', '--git-dir'])).stdout.trim();
  return path.join(path.resolve(workspace, gitDir), UPSTREAM_STATE_FILE);
}

async function readState(workspace: string, target: BuilderTarget): Promise<UpstreamState> {
  try {
    const parsed = JSON.parse(fs.readFileSync(await stateFile(workspace), 'utf8'));
    return {
      base: typeof parsed.base === 'string' && /^[a-f0-9]{40}$/i.test(parsed.base) ? parsed.base : null,
      branch: target.source.officialBranch,
      pending: parsed.pending && typeof parsed.pending.upstream === 'string'
        ? { upstream: parsed.pending.upstream, conflicts: Array.isArray(parsed.pending.conflicts) ? parsed.pending.conflicts : [], startedAt: Number(parsed.pending.startedAt) || 0 }
        : null,
      mode: parsed.mode === 'fork' ? 'fork' : 'private',
    };
  } catch {
    return { base: null, branch: target.source.officialBranch, pending: null, mode: 'private' };
  }
}

async function writeState(workspace: string, state: UpstreamState): Promise<void> {
  fs.writeFileSync(await stateFile(workspace), `${JSON.stringify(state)}\n`, { mode: 0o600 });
}

/** Sync and merge both refuse to run while a merge is waiting to be finished. */
export async function assertNoPendingUpstreamMerge(workspace: string, target: BuilderTarget = activeBuilderTarget()): Promise<void> {
  const state = await readState(workspace, target);
  if (state.pending) {
    throw new UpstreamError(
      `An upstream merge is waiting in ${workspace} (${state.pending.conflicts.length} conflicted file(s)). Resolve the conflicts and call finish_upstream_merge, or call abort_upstream_merge, before syncing.`,
      'UPSTREAM_MERGE_PENDING',
    );
  }
}

// ── Fetch ────────────────────────────────────────────────────────

/** Fetch the official branch into a local ref and return its commit. A fork
 *  checkout's upstream is public, so it is fetched without a credential. */
export async function fetchUpstream(target: BuilderTarget, workspace: string): Promise<string> {
  const credentialAppId = envOverride(target.source.credentialAppIdEnvVar) || target.source.credentialAppId;
  const repositoryUrl = officialCloneUrl(target);
  const { mode } = await readState(workspace, target);
  const credentialToken = mode === 'fork' ? '' : (await requestGitHubSourceCredential(credentialAppId)).token;
  const env = childEnv(credentialToken);
  const remote = `cortex-official-upstream-${target.id}`;
  const ref = `refs/cortex-builder/upstream/${target.source.officialBranch}`;
  try {
    await git(workspace, ['remote', 'remove', remote], { env }).catch(() => undefined);
    await git(workspace, ['remote', 'add', remote, repositoryUrl], { env });
    await git(workspace, ['fetch', '--no-tags', remote, `+refs/heads/${target.source.officialBranch}:${ref}`], { env });
  } finally {
    await git(workspace, ['remote', 'remove', remote], { env }).catch(() => undefined);
  }
  const commit = (await git(workspace, ['rev-parse', `${ref}^{commit}`])).stdout.trim();
  if (!/^[a-f0-9]{40}$/i.test(commit)) throw new UpstreamError(`GitHub returned an invalid ${target.source.officialBranch} commit`, 'UPSTREAM_INVALID');
  return commit;
}

/**
 * The upstream commit this checkout was cut from. Recorded at install; for a
 * checkout made before that, the newest upstream commit that is not newer than
 * the checkout's first commit — which is what a fresh clone at that moment held.
 */
async function resolveBase(workspace: string, state: UpstreamState, upstreamCommit: string): Promise<{ commit: string | null; source: 'recorded' | 'estimated' | 'unknown' }> {
  // Shared history: git knows the base exactly.
  if (state.mode === 'fork') {
    const mergeBase = (await git(workspace, ['merge-base', 'HEAD', upstreamCommit]).catch(() => ({ stdout: '' }))).stdout.trim();
    if (/^[a-f0-9]{40}$/i.test(mergeBase)) return { commit: mergeBase, source: 'recorded' };
  }
  if (state.base) {
    const present = await git(workspace, ['cat-file', '-e', `${state.base}^{commit}`]).then(() => true, () => false);
    if (present) return { commit: state.base, source: 'recorded' };
  }
  const root = (await git(workspace, ['rev-list', '--max-parents=0', 'HEAD'])).stdout.trim().split('\n')[0];
  if (!root) return { commit: null, source: 'unknown' };
  const when = (await git(workspace, ['show', '-s', '--format=%ct', root])).stdout.trim();
  const estimate = (await git(workspace, ['rev-list', '-1', `--before=${when}`, upstreamCommit]).catch(() => ({ stdout: '' }))).stdout.trim();
  return estimate ? { commit: estimate, source: 'estimated' } : { commit: null, source: 'unknown' };
}

async function lines(workspace: string, args: string[]): Promise<string[]> {
  return (await git(workspace, args)).stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

async function dirtyFiles(workspace: string): Promise<string[]> {
  return lines(workspace, ['status', '--porcelain']);
}

// ── Check (read-only) ────────────────────────────────────────────

export async function checkUpstreamUpdates(target: BuilderTarget = activeBuilderTarget()) {
  const workspace = requireDevelopWorkspace(target);
  const state = await readState(workspace, target);
  const upstream = await fetchUpstream(target, workspace);
  const base = await resolveBase(workspace, state, upstream);
  const identity = { repository: officialRepository(target), branch: target.source.officialBranch, commit: upstream };
  if (!base.commit) {
    return {
      upstream: identity,
      base,
      status: 'unknown' as const,
      note: 'Builder cannot tell which upstream commit this source was cut from, so it cannot say what is new. Use request_clean_source to start over from upstream (this discards local work).',
      pendingMerge: state.pending,
    };
  }
  const behind = Number((await git(workspace, ['rev-list', '--count', `${base.commit}..${upstream}`])).stdout.trim()) || 0;
  const upstreamFiles = behind ? await lines(workspace, ['diff', '--name-only', base.commit, upstream]) : [];
  const localFiles = behind ? await lines(workspace, ['diff', '--name-only', base.commit, 'HEAD']) : [];
  const local = new Set(localFiles);
  const overlap = upstreamFiles.filter((file) => local.has(file));
  const commits = behind ? await lines(workspace, ['log', '--format=%h %s', '-n', '20', `${base.commit}..${upstream}`]) : [];
  return {
    upstream: identity,
    base,
    status: behind ? ('behind' as const) : ('current' as const),
    behind,
    commits,
    upstreamChangedFiles: { count: upstreamFiles.length, files: upstreamFiles.slice(0, MAX_LISTED) },
    // Files both sides changed: where a merge can conflict.
    likelyConflicts: { count: overlap.length, files: overlap.slice(0, MAX_LISTED) },
    uncommittedFiles: (await dirtyFiles(workspace)).length,
    pendingMerge: state.pending,
    note: base.source === 'estimated' ? 'The starting point was estimated from the date of the first commit; review the merge result.' : undefined,
    next: behind
      ? 'Commit or sync local changes first, then call merge_upstream.'
      : 'Nothing to merge.',
  };
}

/** Best-effort summary used by the source sync; never throws. */
export async function upstreamSyncWarning(target: BuilderTarget, workspace: string) {
  try {
    const result = await checkUpstreamUpdates(target);
    if (result.status === 'behind') {
      return { status: 'behind' as const, behind: result.behind, message: `Upstream has ${result.behind} newer commit(s) that are not in this source. Call check_upstream_updates and merge_upstream to bring them in.` };
    }
    return { status: result.status };
  } catch (error) {
    return { status: 'unknown' as const, message: `Could not check upstream: ${String((error as Error).message || error).slice(0, 160)}` };
  }
}

// ── Merge ────────────────────────────────────────────────────────

async function unmerged(workspace: string): Promise<string[]> {
  const rows = await lines(workspace, ['ls-files', '-u']);
  return [...new Set(rows.map((row) => row.split('\t')[1]).filter(Boolean))];
}

/** Commit the user's uncommitted work as it stands, so a merge can start from
 *  a clean tree without anything being discarded or pushed. */
async function commitLocalWork(workspace: string, target: BuilderTarget): Promise<void> {
  const user = builderState().auth?.user;
  await git(workspace, ['add', '-A']);
  const staged = await git(workspace, ['diff', '--cached', '--quiet']).then(() => false, () => true);
  if (!staged) return;
  await git(workspace, [
    '-c', `user.name=${user?.name || user?.login || 'Cortex Builder'}`,
    '-c', `user.email=${user?.login || 'cortex-builder'}@users.noreply.github.com`,
    '-c', 'commit.gpgsign=false',
    'commit', '-m', `Save ${target.displayName} changes before updating from upstream`,
  ]);
}

export async function mergeUpstream(target: BuilderTarget = activeBuilderTarget(), options: { commitLocal?: boolean } = {}) {
  if (builderState().activeJob) throw new UpstreamError('Wait for the active release job to finish', 'JOB_ALREADY_RUNNING');
  const workspace = requireDevelopWorkspace(target);
  await assertNoPendingUpstreamMerge(workspace, target);
  if (options.commitLocal && (await dirtyFiles(workspace)).length) await commitLocalWork(workspace, target);
  const dirty = await dirtyFiles(workspace);
  if (dirty.length) {
    throw new UpstreamError(`The source has ${dirty.length} uncommitted change(s). Run request_source_sync first (it commits them), then merge.`, 'SOURCE_DIRTY');
  }
  const state = await readState(workspace, target);
  const upstream = await fetchUpstream(target, workspace);
  const base = await resolveBase(workspace, state, upstream);
  if (!base.commit) throw new UpstreamError('Builder cannot tell which upstream commit this source was cut from, so it cannot merge safely. Use request_clean_source to start over (this discards local work).', 'BASE_UNKNOWN');
  if (base.commit === upstream) return { merged: false, upstream, message: 'Already up to date with upstream.' };

  const head = (await git(workspace, ['rev-parse', 'HEAD'])).stdout.trim();
  // Three-way merge of base, ours and theirs without needing shared history.
  await git(workspace, ['read-tree', '-m', '-u', base.commit, 'HEAD', upstream]);
  await git(workspace, ['merge-index', '-o', 'git-merge-one-file', '-a']).catch(() => undefined);
  const conflicts = await unmerged(workspace);
  if (conflicts.length) {
    await writeState(workspace, { base: base.commit, branch: state.branch, pending: { upstream, conflicts, startedAt: Date.now() }, mode: state.mode });
    return {
      merged: false,
      conflicts: { count: conflicts.length, files: conflicts.slice(0, MAX_LISTED) },
      upstream,
      baseSource: base.source,
      next: 'Resolve every conflicted file (remove the <<<<<<< ======= >>>>>>> markers, or delete the file), then call finish_upstream_merge. To give up, call abort_upstream_merge; nothing was lost because the source was clean.',
    };
  }
  const commit = await commitMerge(workspace, target, state, upstream, head);
  return { merged: true, upstream, commit, baseSource: base.source, next: 'Run run_electron_dev to check it still works, then request_source_sync.' };
}

async function commitMerge(workspace: string, target: BuilderTarget, state: UpstreamState, upstream: string, previousHead: string): Promise<string> {
  await git(workspace, ['add', '-A']);
  // A fork records upstream as the merge's second parent, so GitHub and git
  // see the user's fork as containing upstream (even when the tree is
  // unchanged). A private checkout has no shared history to point at.
  const fork = state.mode === 'fork';
  const changed = fork || (await git(workspace, ['diff', '--cached', '--quiet']).then(() => false, () => true));
  if (changed) {
    const gitDir = path.resolve(workspace, (await git(workspace, ['rev-parse', '--git-dir'])).stdout.trim());
    const mergeHead = path.join(gitDir, 'MERGE_HEAD');
    if (fork) fs.writeFileSync(mergeHead, `${upstream}\n`);
    try {
      await git(workspace, [
        '-c', 'user.name=Cortex Builder',
        '-c', 'user.email=cortex-builder@users.noreply.github.com',
        '-c', 'commit.gpgsign=false',
        'commit', '-m', `Merge ${target.displayName} upstream ${upstream.slice(0, 12)}`,
      ]);
    } finally {
      if (fork) fs.rmSync(mergeHead, { force: true });
    }
  }
  await writeState(workspace, { base: upstream, branch: state.branch, pending: null, mode: state.mode });
  // New upstream commits usually bring dependency changes.
  await installTargetDependencies(target).catch(() => undefined);
  return changed ? (await git(workspace, ['rev-parse', 'HEAD'])).stdout.trim() : previousHead;
}

export async function finishUpstreamMerge(target: BuilderTarget = activeBuilderTarget()) {
  const workspace = requireDevelopWorkspace(target);
  const state = await readState(workspace, target);
  if (!state.pending) throw new UpstreamError('There is no upstream merge waiting to be finished', 'NO_PENDING_MERGE');
  const stillMarked: string[] = [];
  for (const file of state.pending.conflicts) {
    const full = path.join(workspace, file);
    let text: string | null = null;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      text = null; // deleted: counts as resolved
    }
    if (text !== null && hasMarkers(text)) stillMarked.push(file);
  }
  if (stillMarked.length) {
    throw new UpstreamError(`Conflict markers remain in ${stillMarked.slice(0, 5).join(', ')}${stillMarked.length > 5 ? ` and ${stillMarked.length - 5} more` : ''}. Resolve them, then call finish_upstream_merge again.`, 'CONFLICTS_REMAIN');
  }
  const previous = (await git(workspace, ['rev-parse', 'HEAD'])).stdout.trim();
  const commit = await commitMerge(workspace, target, state, state.pending.upstream, previous);
  return { merged: true, upstream: state.pending.upstream, commit, next: 'Run run_electron_dev to check it still works, then request_source_sync.' };
}

export async function abortUpstreamMerge(target: BuilderTarget = activeBuilderTarget()) {
  const workspace = requireDevelopWorkspace(target);
  const state = await readState(workspace, target);
  if (!state.pending) throw new UpstreamError('There is no upstream merge to abort', 'NO_PENDING_MERGE');
  // The merge only started from a clean tree, so this loses nothing but the merge.
  await git(workspace, ['reset', '--hard', 'HEAD']);
  await writeState(workspace, { ...state, pending: null });
  return { aborted: true, commit: (await git(workspace, ['rev-parse', 'HEAD'])).stdout.trim() };
}

// Two different checkouts, deliberately kept apart:
//
//  • the Develop workspace (~/CortexDev/<target>) is the user's own working
//    copy of a Builder target's source. Ordinary maintenance never rewrites
//    it; source-sync.ts only commits and pushes what the user already wrote
//    there. The separately confirmed MCP source-clean flow is the destructive
//    exception, and (for now) is wired for the Cortex target only.
//  • the build workspace (BUILDER_REPOSITORIES_DIR/<repo id>) is a disposable
//    clone of the selected GitHub repository, hard-reset before every build
//    so a release is always built from what the repository actually contains.

import fs from 'fs';
import path from 'path';
import { BUILDER_REPOSITORIES_DIR } from '../paths';
import { targetWorkspaceIfReady, targetWorkspacePath } from '../cortex-develop-source';
import { builderTarget, defaultBuilderTarget } from './targets';
import type { BuilderTarget } from './target-types';
import { childEnv, git, GIT_NETWORK_SAFETY, runCommand, type RunOptions } from './process';
import { builderState, ensurePrivateDir, type Repository } from './store';
import { withGitDetail } from './git-errors';

// CORTEX_DEVELOP_WORKSPACE is an env override, so re-validate what it points at
// before running git — or spawning a terminal — inside it. `/etc`, `/tmp` and
// `/var` are symlinks into `/private` on macOS and this check runs after
// realpath, so the resolved forms are listed too.
const DENIED_WORKSPACE_ROOTS = [
  '/System', '/Library', '/usr', '/bin', '/sbin', '/Applications',
  '/etc', '/tmp', '/var',
  '/private/etc', '/private/tmp', '/private/var',
];

export function assertWorkspaceAllowed(workspace: string): string {
  if (!workspace || !path.isAbsolute(workspace)) {
    throw new Error('The Cortex source workspace must be an absolute path');
  }
  const resolved = fs.realpathSync(workspace);
  const home = fs.realpathSync(process.env.HOME || '');
  if (resolved === '/' || resolved === home) {
    throw new Error('The Cortex source workspace must not be the filesystem or home root');
  }
  if (DENIED_WORKSPACE_ROOTS.some((root) => resolved === root || resolved.startsWith(`${root}/`))) {
    throw new Error(`The Cortex source workspace must not live under ${resolved}`);
  }
  return resolved;
}

/** The Builder target the workspace/develop-run/status surfaces operate on
 *  when a caller doesn't name one explicitly — the last one selected via
 *  POST /api/builder/targets, defaulting to Cortex. This is server state, not
 *  request input: a request can only choose among the compiled-in registry
 *  by id (see app/api/builder/targets/route.ts), never point it anywhere else. */
export function activeBuilderTarget(): BuilderTarget {
  return builderTarget(builderState().activeTargetId) || defaultBuilderTarget();
}

export interface DevelopWorkspaceState {
  path: string;
  ready: boolean;
  branch: string | null;
  commit: string | null;
  subject: string | null;
  dirtyFiles: number;
  error: string | null;
}

async function gitOutput(workspace: string, args: string[]): Promise<string> {
  const { stdout } = await git(workspace, args);
  return stdout.trim();
}

/** Everything the overlay's workspace card shows. Never throws: a missing or
 *  broken checkout is a state the card renders, not an error the UI must handle. */
export async function developWorkspaceState(target: BuilderTarget = activeBuilderTarget()): Promise<DevelopWorkspaceState> {
  const base: DevelopWorkspaceState = {
    path: targetWorkspacePath(target),
    ready: false,
    branch: null,
    commit: null,
    subject: null,
    dirtyFiles: 0,
    error: null,
  };
  const workspace = targetWorkspaceIfReady(target);
  if (!workspace) return base;
  try {
    assertWorkspaceAllowed(workspace);
    const [branch, commit, subject, status] = await Promise.all([
      gitOutput(workspace, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ''),
      gitOutput(workspace, ['rev-parse', 'HEAD']).catch(() => ''),
      gitOutput(workspace, ['log', '-1', '--pretty=%s']).catch(() => ''),
      // Polled every few seconds: without --no-optional-locks the status
      // refresh takes index.lock and races a sync's `git add`/`commit`.
      gitOutput(workspace, ['--no-optional-locks', 'status', '--porcelain']).catch(() => ''),
    ]);
    return {
      ...base,
      ready: true,
      branch: branch || null,
      commit: commit || null,
      subject: subject ? subject.slice(0, 200) : null,
      dirtyFiles: status ? status.split('\n').filter(Boolean).length : 0,
    };
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : 'Workspace is unreadable' };
  }
}

export function requireDevelopWorkspace(target: BuilderTarget = activeBuilderTarget()): string {
  const workspace = targetWorkspaceIfReady(target);
  if (!workspace) {
    throw new Error(`The ${target.displayName} source has not been downloaded yet. Repair the workspace at ${targetWorkspacePath(target)} first.`);
  }
  return assertWorkspaceAllowed(workspace);
}

export function safeRepoDir(repo: Repository): string {
  const target = path.join(BUILDER_REPOSITORIES_DIR, String(repo.id));
  if (path.dirname(target) !== BUILDER_REPOSITORIES_DIR) throw new Error('Invalid repository workspace');
  return target;
}

/** Clones the selected repository once, then resets it to the remote default
 *  branch before every build. */
/** `git clean -fdx` exits 1 when something writes into a directory it is
 *  removing (Finder drops a .DS_Store into a folder the user has open). The
 *  next attempt succeeds, so a few spaced retries absorb the race. */
async function cleanBuildWorkspace(repoDir: string, onData?: RunOptions['onData']): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await git(repoDir, ['clean', '-fdx'], { onData });
      return;
    } catch (error) {
      if (attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }
}

/** The selected repository has no default branch on GitHub yet: the source
 *  was never pushed there, so there is nothing to release. */
export class SourceNotSyncedError extends Error {
  readonly code = 'SOURCE_NOT_SYNCED';

  constructor(repo: Repository) {
    super(`${repo.fullName} has no ${repo.defaultBranch} branch on GitHub yet. A release is built from GitHub, so sync your source to ${repo.fullName} first (Sync source step), then release.`);
  }
}

export async function ensureBuildWorkspace(
  repo: Repository,
  onData?: RunOptions['onData'],
): Promise<string> {
  const repoDir = safeRepoDir(repo);
  ensurePrivateDir(BUILDER_REPOSITORIES_DIR);
  if (!fs.existsSync(path.join(repoDir, '.git'))) {
    if (fs.existsSync(repoDir) && fs.readdirSync(repoDir).length) {
      throw new Error('Builder workspace exists but is not a Git repository');
    }
    await runCommand('git', [...GIT_NETWORK_SAFETY, 'clone', '--origin', 'origin', repo.cloneUrl, repoDir], {
      env: childEnv(),
      onData,
    });
  }
  const remote = (await git(repoDir, ['remote', 'get-url', 'origin'])).stdout.trim().replace(/\.git$/, '');
  const expected = repo.cloneUrl.replace(/\.git$/, '');
  if (remote !== expected) throw new Error('Cached workspace points to a different repository');
  try {
    // Explicit refspecs: a clone made while the repository was still empty (the
    // user created it, then Builder cloned it before the first sync) has no
    // fetch refspec, so a plain fetch never creates origin/<branch>. Tags are
    // force-updated: this clone is disposable, and a tag GitHub moved since
    // (Builder re-pins builder-windows/<tag> on a Windows retry) otherwise fails
    // the whole fetch with "would clobber existing tag".
    await git(repoDir, ['fetch', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*'], { onData });
  } catch (error) {
    throw withGitDetail(error);
  }
  // A release builds what GitHub holds, not the local source. A repository that
  // was never synced has no default branch yet, and checking it out would fail
  // with git's bare "'origin/main' is not a commit": name the step that fixes it.
  const branchRef = `refs/remotes/origin/${repo.defaultBranch}`;
  const hasBranch = await git(repoDir, ['rev-parse', '--verify', '--quiet', `${branchRef}^{commit}`]).then(() => true, () => false);
  if (!hasBranch) {
    throw new SourceNotSyncedError(repo);
  }
  try {
    // -f: a failed build leaves modified tracked files behind (the stamped
    // version.json, for one) and a plain checkout would refuse to switch. This
    // checkout is disposable and reset to the remote right after.
    await git(repoDir, ['checkout', '-f', '-B', 'cortex-builder', `origin/${repo.defaultBranch}`], { onData });
    await git(repoDir, ['reset', '--hard', `origin/${repo.defaultBranch}`], { onData });
  } catch (error) {
    throw withGitDetail(error);
  }
  await cleanBuildWorkspace(repoDir, onData);
  return repoDir;
}

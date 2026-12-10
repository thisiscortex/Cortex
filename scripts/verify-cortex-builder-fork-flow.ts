// Hermetic checks for Cortex Builder's fork source flow (lib/builder/source-mode.ts):
// mode resolution, the fork checkout preparation, real two-parent upstream
// merges, and the force-push guard that lets a sync rewind upstream-only fork
// commits but never the user's own. Uses local git repositories only — no
// GitHub, no network.
//
//   bun scripts/verify-cortex-builder-fork-flow.ts

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Builder refuses workspaces under /var and /tmp (where os.tmpdir() lives on
// macOS), so the fixtures go in a throwaway directory under HOME.
const scratch = fs.mkdtempSync(path.join(os.homedir(), '.cortex-builder-fork-verify-'));
const stateDir = path.join(scratch, 'state');
fs.mkdirSync(stateDir);
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = path.join(scratch, 'project');
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR);
delete process.env.CORTEX_BUILDER_SOURCE_MODE;

const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', [
  '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args,
], { cwd, encoding: 'utf8' }).trim();
const commitFile = (cwd: string, file: string, content: string, message: string) => {
  fs.writeFileSync(path.join(cwd, file), content);
  gitIn(cwd, 'add', '-A');
  gitIn(cwd, 'commit', '-qm', message);
  return gitIn(cwd, 'rev-parse', 'HEAD');
};
const parents = (cwd: string, ref = 'HEAD') => gitIn(cwd, 'rev-list', '--parents', '-n', '1', ref).split(' ').slice(1);

try {
  const mode = await import('../lib/builder/source-mode');
  const { CORTEX_BUILDER_TARGET, prepareForkCheckout, customizeTargetAppIdentity } = await import('../lib/cortex-develop-source');
  const upstream = await import('../lib/builder/upstream');
  const { assertRemoteNotOverwritten } = await import('../lib/builder/source-sync');

  // ── Mode resolution ───────────────────────────────────────────
  assert.equal(CORTEX_BUILDER_TARGET.source.forkWhenPublic, true, 'Cortex opts into the fork flow');
  const optedOut = { ...CORTEX_BUILDER_TARGET, source: { ...CORTEX_BUILDER_TARGET.source, forkWhenPublic: false } };
  process.env.CORTEX_BUILDER_SOURCE_MODE = 'fork';
  assert.equal(await mode.resolveSourceMode(optedOut), 'private', 'a target without forkWhenPublic never forks, even when forced');
  assert.equal(await mode.resolveSourceMode(CORTEX_BUILDER_TARGET), 'fork', 'the env override forces fork');
  assert.equal(mode.peekSourceMode(CORTEX_BUILDER_TARGET), 'fork');
  process.env.CORTEX_BUILDER_SOURCE_MODE = 'private';
  assert.equal(await mode.resolveSourceMode(CORTEX_BUILDER_TARGET), 'private', 'the env override forces private');
  process.env.CORTEX_BUILDER_SOURCE_MODE = 'fork';

  // ── Fixtures: the "official" repository and a fake target on it ──
  const official = path.join(scratch, 'official');
  fs.mkdirSync(official);
  gitIn(official, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(official, 'profile.json'), `${JSON.stringify({ appId: 'com.official', productName: 'Official' }, null, 2)}\n`);
  commitFile(official, 'a.txt', 'one\n', 'first');
  const clonedFrom = commitFile(official, 'b.txt', 'b\n', 'second');

  const workspaceRoot = path.join(scratch, 'dev');
  const target = {
    ...CORTEX_BUILDER_TARGET,
    id: 'cortex',
    source: { ...CORTEX_BUILDER_TARGET.source, repositoryUrl: official, repositoryUrlEnvVar: undefined, officialBranch: 'main' },
    workspace: { root: workspaceRoot, directoryName: 'Fork', rootEnvVar: undefined, pathEnvVar: undefined },
    identity: {
      bundleId: 'com.local.fork.development',
      productName: 'Fork Development',
      edits: [{ file: 'profile.json', kind: 'json-set' as const, pointer: '/appId', value: '@bundleId' as const }],
      gate: [],
    },
  };
  const workspace = path.join(workspaceRoot, 'Fork');
  fs.mkdirSync(workspaceRoot);
  execFileSync('git', ['clone', '-q', official, workspace]);

  // A pre-fork checkout (no recorded mode) is private.
  assert.equal(mode.workspaceSourceMode(workspace), 'private', 'checkouts without a recorded mode stay private');

  // ── Install: keep history, drop origin, identity as one commit on top ──
  customizeTargetAppIdentity(target, workspace);
  await prepareForkCheckout(target, workspace, clonedFrom);
  assert.equal(mode.workspaceSourceMode(workspace), 'fork');
  assert.equal(gitIn(workspace, 'remote'), '', 'origin is removed; Builder uses its own temporary remotes');
  assert.equal(gitIn(workspace, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.deepEqual(parents(workspace), [clonedFrom], 'the identity commit sits directly on the official commit');
  assert.match(fs.readFileSync(path.join(workspace, 'profile.json'), 'utf8'), /com\.local\.fork\.development/);
  assert.equal(gitIn(workspace, 'status', '--porcelain'), '', 'the identity change is committed');

  // ── Upstream merge without conflicts → two-parent merge commit ──
  const upstreamNew = commitFile(official, 'c.txt', 'c\n', 'third');
  const check = await upstream.checkUpstreamUpdates(target);
  assert.equal(check.status, 'behind');
  assert.equal(check.base.commit, clonedFrom, 'the base is git\'s own merge-base');
  const merged = await upstream.mergeUpstream(target);
  assert.equal(merged.merged, true);
  assert.equal(parents(workspace)[1], upstreamNew, 'the merge records upstream as its second parent');
  assert.equal(gitIn(workspace, 'merge-base', '--is-ancestor', upstreamNew, 'HEAD') === '', true);
  assert.equal(fs.existsSync(path.join(workspace, '.git', 'MERGE_HEAD')), false, 'no MERGE_HEAD is left behind');
  assert.equal(mode.workspaceSourceMode(workspace), 'fork', 'a merge keeps the recorded mode');
  assert.equal((await upstream.checkUpstreamUpdates(target)).status, 'current');

  // ── Conflicting upstream change → resolve → finish ──
  commitFile(workspace, 'a.txt', 'mine\n', 'user change');
  const upstreamConflict = commitFile(official, 'a.txt', 'theirs\n', 'upstream change');
  const conflicted = await upstream.mergeUpstream(target);
  assert.equal(conflicted.merged, false);
  assert.deepEqual(conflicted.conflicts?.files, ['a.txt']);
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'mine and theirs\n');
  const finished = await upstream.finishUpstreamMerge(target);
  assert.equal(finished.merged, true);
  assert.equal(parents(workspace)[1], upstreamConflict, 'a resolved merge also records upstream');
  assert.equal(mode.workspaceSourceMode(workspace), 'fork');

  // ── Force-push guard on a fork ──
  // The fork was created from a NEWER official commit than the checkout holds
  // locally: rewinding it is safe because every commit there is upstream's.
  const forkRemote = path.join(scratch, 'fork.git');
  const upstreamAhead = commitFile(official, 'd.txt', 'd\n', 'newer than the checkout');
  execFileSync('git', ['clone', '-q', '--bare', official, forkRemote]);
  gitIn(workspace, 'remote', 'add', 'sync', forkRemote);
  await assert.rejects(
    assertRemoteNotOverwritten(workspace, 'sync', null, false, null),
    (error: { code?: string }) => error.code === 'REMOTE_HAS_OTHER_COMMITS',
    'without the fork flow an unknown remote head is protected',
  );
  await assertRemoteNotOverwritten(workspace, 'sync', null, false, target);

  // A commit the user made on GitHub is not upstream's: still protected.
  const githubEdit = path.join(scratch, 'github-edit');
  execFileSync('git', ['clone', '-q', forkRemote, githubEdit]);
  commitFile(githubEdit, 'web.txt', 'edited on github\n', 'edit on github');
  gitIn(githubEdit, 'push', '-q', 'origin', 'main');
  await assert.rejects(
    assertRemoteNotOverwritten(workspace, 'sync', null, false, target),
    (error: { code?: string }) => error.code === 'REMOTE_HAS_OTHER_COMMITS',
    'a fork commit that is not upstream\'s must not be erased',
  );
  assert.ok(upstreamAhead);

  // ── A private checkout keeps the squash-and-three-way behaviour ──
  const priv = path.join(scratch, 'private');
  fs.mkdirSync(priv);
  gitIn(priv, 'init', '-q', '-b', 'main');
  commitFile(priv, 'x.txt', 'x\n', 'squashed');
  mode.writeInitialUpstreamState(priv, clonedFrom, 'main', 'private');
  assert.equal(mode.workspaceSourceMode(priv), 'private');

  console.log('Cortex Builder fork flow verification passed.');
} finally {
  delete process.env.CORTEX_BUILDER_SOURCE_MODE;
  fs.rmSync(scratch, { recursive: true, force: true });
}

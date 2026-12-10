// Live verification of the destructive Builder MCP source-clean domain flow.
//
// This deliberately uses the saved App Store license and the same
// thisiscortex-issued, short-lived GitHub source credential as Builder install.
// The destructive target is redirected to a fresh temporary repository; the
// user's configured ~/CortexDev checkout is never imported or touched.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const temporaryRoot = fs.mkdtempSync(path.join(process.cwd(), '.cortex-source-clean-live-'));
const workspace = path.join(temporaryRoot, 'workspace');
const builderStateDir = path.join(temporaryRoot, 'builder-state');

process.env.CORTEX_DEVELOP_ROOT = temporaryRoot;
process.env.CORTEX_DEVELOP_WORKSPACE = workspace;
process.env.CORTEX_BUILDER_STATE_DIR = builderStateDir;

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: workspace, encoding: 'utf8' }).trim();
}

try {
  const { syncCortexDevelopWorkspace } = await import('../lib/cortex-develop-source');
  const installed = await syncCortexDevelopWorkspace();
  assert.equal(installed.state, 'cloned');
  assert.equal(installed.workspace, workspace);
  assert.match(installed.commit || '', /^[a-f0-9]{40}$/i);
  assert.equal(git(['remote']), '',
    'the installed Develop checkout must be detached from the official repository');
  assert.equal(fs.existsSync(path.join(workspace, 'node_modules', '.bin', 'next')), true,
    'Builder install must finish bun install before reporting the source ready');

  git(['checkout', '-qb', 'local-work']);
  git(['config', 'user.name', 'Cortex source-clean verifier']);
  git(['config', 'user.email', 'verify@localhost']);
  fs.appendFileSync(path.join(workspace, '.gitignore'), '\n*.secret\n');
  fs.writeFileSync(path.join(workspace, 'local-only.txt'), 'first local commit\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'local base']);
  fs.writeFileSync(path.join(workspace, 'local-only.txt'), 'second local commit\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'local commit that clean must discard']);

  fs.writeFileSync(path.join(workspace, 'untracked.txt'), 'remove me\n');
  fs.writeFileSync(path.join(workspace, 'ignored.secret'), 'remove me too\n');
  fs.appendFileSync(path.join(workspace, 'local-only.txt'), 'dirty tracked change\n');
  const nestedRepository = path.join(workspace, 'nested-repository');
  fs.mkdirSync(nestedRepository);
  execFileSync('git', ['init', '-q'], { cwd: nestedRepository, stdio: 'ignore' });

  const before = git(['rev-parse', 'HEAD']);
  const { requestSourceClean, decideSourceClean } = await import('../lib/builder/source-clean');

  const pending = await requestSourceClean();
  assert.equal(pending?.status, 'pending');
  assert.equal(pending?.workspace, workspace);
  assert.equal(pending?.repository, 'thisiscortex/Cortex-AI');
  assert.equal(pending?.branch, 'main');
  assert.equal(pending?.currentCommit, before);
  assert.ok(fs.existsSync(path.join(workspace, 'untracked.txt')),
    'requesting clean must not mutate the workspace');
  assert.ok(fs.existsSync(path.join(workspace, 'ignored.secret')),
    'requesting clean must not remove ignored files');

  const completed = await decideSourceClean(pending!.id, 'confirm');
  assert.equal(completed.confirmation?.status, 'completed');
  assert.equal(completed.result?.repository, 'thisiscortex/Cortex-AI');
  assert.equal(completed.result?.branch, 'main');
  assert.match(completed.result?.commit || '', /^[a-f0-9]{40}$/i);
  assert.notEqual(completed.result?.commit, before);
  assert.equal(git(['rev-parse', 'HEAD']), completed.result?.commit);
  assert.equal(git(['branch', '--show-current']), 'main');
  assert.equal(git(['remote']), '',
    'clean must detach the prepared Develop checkout from the official repository');
  // A private source keeps its history: the official source is one new
  // Cortex Builder commit on top of the discarded local commits.
  assert.equal(git(['rev-parse', 'HEAD~1']), before);
  assert.equal(completed.result?.historyKept, true);
  assert.equal(git(['show', '-s', '--format=%an <%ae>', 'HEAD']),
    'Cortex Builder <cortex-builder@users.noreply.github.com>');
  const cleanedPackage = JSON.parse(fs.readFileSync(path.join(workspace, 'package.json'), 'utf8'));
  assert.equal(cleanedPackage.build?.appId, 'com.local.cortex.development');
  assert.equal(cleanedPackage.build?.productName, 'Cortex Development');
  assert.match(fs.readFileSync(path.join(workspace, 'install.sh'), 'utf8'), /^APP_NAME="Cortex Development"$/m);
  assert.equal(git(['status', '--porcelain']), '');
  assert.equal(fs.existsSync(path.join(workspace, 'local-only.txt')), false);
  assert.equal(fs.existsSync(path.join(workspace, 'untracked.txt')), false);
  assert.equal(fs.existsSync(path.join(workspace, 'ignored.secret')), false);
  assert.equal(fs.existsSync(nestedRepository), false);
  assert.equal(fs.existsSync(path.join(workspace, 'node_modules')), true,
    'source clean must reinstall the dependencies removed by git clean -ffdx');
  assert.equal(fs.existsSync(path.join(workspace, 'node_modules', '.bin', 'next')), true,
    'the cleaned source must be ready for bun run electron:dev');

  console.log(
    `Cortex Builder live install + source-clean passed: thisiscortex credential -> GIT_ASKPASS clone/fetch -> development identity/history -> bun install (${completed.result!.commit.slice(0, 12)}).`,
  );
} finally {
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
}

// Hermetic checks for how a Builder release recovers and what it builds:
//  - a single-architecture macOS release builds, verifies and uploads only
//    that architecture (and a target that cannot falls back to both);
//  - a failed job whose commit the source moved past is reported as blocked
//    (the UI then offers a new release instead of a retry that would refuse);
//  - a retry keeps the failed job's own signing and architecture choices;
//  - a failed job's log yields the line that says why, not the wrapper exit.
// No network, no git remote: run with `bun run verify:builder-release-recovery`.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.CORTEX_BUILDER_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-recovery-state-'));
process.env.CORTEX_PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-recovery-project-'));

const plan = await import('../lib/builder/release-plan');
const { CORTEX_BUILDER_TARGET } = await import('../lib/cortex-develop-source');
const { CALLBOT_BUILDER_TARGET } = await import('../lib/builder/targets/callbot');
const store = await import('../lib/builder/store');
const release = await import('../lib/builder/release');
const confirmations = await import('../lib/builder/confirmations');
const { failureExcerpt } = await import('../components/cortex-builder/releaseParts');

const base = {
  workspace: '/tmp/ws',
  tag: 'cortex-v0.0.1',
  commit: 'a'.repeat(40),
  sourceRepo: 'octocat/Cortex-AI',
  publishRepo: 'octocat/cortex-ai-sessions-dist',
  publishTarget: 'main',
  signed: false,
  buildDmg: false,
};
const zips = (p: ReturnType<typeof plan.buildReleasePlan>) => p.artifacts.filter((a) => a.kind === 'app-zip').map((a) => a.name);

// ── Architecture selection ──────────────────────────────────────
assert.equal(plan.supportsSingleMacArch(CORTEX_BUILDER_TARGET), true, 'Cortex packages both architectures and can build one');
assert.equal(plan.supportsSingleMacArch(CALLBOT_BUILDER_TARGET), false, 'CallBot only ever builds Apple Silicon');

const both = plan.buildReleasePlan({ ...base, target: CORTEX_BUILDER_TARGET });
assert.equal(both.macArch, 'both');
assert.deepEqual(zips(both), ['Cortex-arm64.zip', 'Cortex-x64.zip']);
assert.equal(both.buildSteps[1].command, 'bun');
assert.deepEqual(both.buildSteps[1].args, ['run', 'dist:dir:both'], 'the default release is unchanged');
assert.ok(!('singleArch' in both.buildSteps[1]), 'the variants stay out of the plan the driver reads');
assert.deepEqual([both.verifyEmbedded?.artifact, ...(both.verifyEmbedded?.artifacts || [])], ['Cortex-arm64.zip', 'Cortex-x64.zip']);

const arm = plan.buildReleasePlan({ ...base, target: CORTEX_BUILDER_TARGET, macArch: 'arm64' });
assert.equal(arm.macArch, 'arm64');
assert.deepEqual(zips(arm), ['Cortex-arm64.zip'], 'an Apple Silicon release uploads no Intel zip');
assert.ok(arm.artifacts.some((a) => a.kind === 'tar'), 'the support archive is still published');
assert.equal(arm.buildSteps[1].command, 'node');
assert.deepEqual(arm.buildSteps[1].args, ['scripts/build-macos-architectures.mjs', '--arch', 'arm64']);
assert.match(arm.buildSteps[1].phase, /Apple Silicon$/);
assert.deepEqual(arm.buildSteps[1].env, both.buildSteps[1].env, 'the single-arch step keeps the build environment');
assert.deepEqual(arm.buildSteps[1].signedEnv, both.buildSteps[1].signedEnv, 'and its signing environment');
assert.equal(arm.verifyEmbedded?.artifact, 'Cortex-arm64.zip');
assert.deepEqual(arm.verifyEmbedded?.artifacts, []);

const intel = plan.buildReleasePlan({ ...base, target: CORTEX_BUILDER_TARGET, macArch: 'x64' });
assert.deepEqual(zips(intel), ['Cortex-x64.zip']);
assert.deepEqual(intel.buildSteps[1].args, ['scripts/build-macos-architectures.mjs', '--arch', 'x64']);
assert.equal(intel.verifyEmbedded?.artifact, 'Cortex-x64.zip', 'the embedded-version check moves to the zip that exists');

const callbot = plan.buildReleasePlan({ ...base, target: CALLBOT_BUILDER_TARGET, macArch: 'x64' });
assert.equal(callbot.macArch, 'both', 'a target that cannot build one architecture ignores the request');
assert.deepEqual(callbot.artifacts, CALLBOT_BUILDER_TARGET.artifacts);

// validateArtifacts: an Apple Silicon build has no Intel zip and must still pass.
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-recovery-ws-'));
fs.writeFileSync(path.join(workspace, 'Cortex-arm64.zip'), 'zip');
fs.writeFileSync(path.join(workspace, 'support.tar.gz'), 'tar');
const validated = plan.validateArtifacts(CORTEX_BUILDER_TARGET, workspace, false, 'arm64').map((a) => a.uploadName);
assert.deepEqual(validated.sort(), ['Cortex-arm64.zip', 'support.tar.gz']);
if (process.platform === 'darwin') {
  assert.throws(() => plan.validateArtifacts(CORTEX_BUILDER_TARGET, workspace, false, 'both'), /Cortex-x64\.zip/,
    'a two-architecture release still requires both zips');
}

// ── A failed job the source moved past ──────────────────────────
const record = store.targetRecord('cortex');
const failed = {
  id: 'job-1', targetId: 'cortex', state: 'error' as const, phase: 'Build failed',
  repo: 'octocat/Cortex-AI', publishRepo: 'octocat/cortex-ai-sessions-dist', tag: 'cortex-v0.0.1',
  commit: 'e'.repeat(40), startedAt: 1, completedAt: 2, error: '/bin/bash exited with 1', tail: '',
  result: null, commands: null, buildDmg: true, buildWindows: false, signed: false, macArch: 'x64' as const, windows: null,
};
record.lastJob = failed;
record.sourceSync = { repository: 'octocat/Cortex-AI', commit: 'e'.repeat(40) };
assert.equal(release.retryBlock(CORTEX_BUILDER_TARGET), null, 'the same commit can be retried');
record.sourceSync = { repository: 'octocat/Cortex-AI', commit: 'f'.repeat(40) };
assert.deepEqual(release.retryBlock(CORTEX_BUILDER_TARGET), { reason: 'source-moved', commit: 'f'.repeat(40) },
  'after a sync of another commit, the job is reported as needing a new release');
record.sourceSync = { repository: 'someone/else', commit: 'f'.repeat(40) };
assert.equal(release.retryBlock(CORTEX_BUILDER_TARGET), null, 'a sync to another repository says nothing about this job');
record.lastJob = { ...failed, state: 'completed' };
record.sourceSync = { repository: 'octocat/Cortex-AI', commit: 'f'.repeat(40) };
assert.equal(release.retryBlock(CORTEX_BUILDER_TARGET), null, 'only failed or stopped jobs are retried');

// The job keeps what it was asked for.
const snap = release.jobSnapshot({ ...failed })!;
assert.equal(snap.signed, false);
assert.equal(snap.macArch, 'x64');
assert.equal(release.jobSnapshot({ ...failed, macArch: undefined })!.macArch, 'both', 'older jobs built both');

// ── A retry rebuilds the failed job's own choices ───────────────
record.lastJob = failed;
const retry = confirmations.requestRetry({ signed: true, buildDmg: true, macArch: 'both' }, CORTEX_BUILDER_TARGET)!;
assert.equal(retry.signed, false, 'a retry of an unsigned build is not suddenly signed (and does not ask for a certificate)');
assert.equal(retry.macArch, 'x64', 'a retry builds the architecture the failed job built');
record.lastJob = { ...failed, signed: undefined, macArch: undefined };
const legacy = confirmations.requestRetry({ signed: true, buildDmg: false }, CORTEX_BUILDER_TARGET)!;
assert.equal(legacy.signed, true, 'a job recorded before signing was kept falls back to the request');
assert.equal(legacy.macArch, 'both');
confirmations.invalidateConfirmation('test over');

// ── Why a build failed ──────────────────────────────────────────
const tail = [
  '  • packaging       platform=darwin arch=arm64 electron=37.2.0',
  '⨯ Cannot find module \'@img/sharp-darwin-arm64\'',
  'Error: /Users/u/.cortex-ai-sessions/builder/repositories/1/dist-electron/mac-arm64/Cortex Development.app arm64 failed (1)',
  '    at ChildProcess.<anonymous> (file:///x/scripts/build-macos-architectures.mjs:50:19)',
  '    at ChildProcess.emit (node:events:519:28)',
  'Node.js v22.22.0',
  'error: script "dist:dir:both" exited with code 1',
  '/bin/bash exited with 1',
].join('\n');
assert.equal(failureExcerpt(tail), '⨯ Cannot find module \'@img/sharp-darwin-arm64\'', 'the first real error wins over the wrappers');
assert.equal(failureExcerpt('error: script "dist:dir:both" exited with code 1\n/bin/bash exited with 1'), null,
  'wrapper lines alone are not a reason');
assert.equal(failureExcerpt(''), null);

console.log('Cortex Builder release recovery verification passed.');
process.exit(0);

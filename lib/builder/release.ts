// Release candidate, preflight, and the build/publish job runner.
//
// The job is a detached two-phase cortex-release-driver.sh child (build, then
// publish). It reports progress by printing `CORTEX_BUILDER_PHASE=` lines and
// finishes with a single `CORTEX_BUILDER_RESULT=` JSON line; nothing else
// about the build is interpreted here. Job state lives on the process-wide
// builder state so the UI can poll it from any request, and is mirrored to
// owner-only files so the last job survives a restart.
//
// Every function here takes an explicit Builder target (defaulting to the
// active one) because a publish/retry confirmation must build for whichever
// target it was created for, even if the UI's active target changed while
// the confirmation was pending — see lib/builder/confirmations.ts.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { BUILDER_JOBS_DIR } from '../paths';
import { securePrivateState } from '../private-state';
import type { BuilderTarget, IdentityGate, MacArch } from './target-types';
import {
  bumpTag,
  installCommands,
  isBumpKind,
  parseTag,
  redact,
  withPublishedAssetUrls,
  type BumpKind,
  type ReleaseResult,
} from './core';
import {
  activeTargetRecord,
  bumpRevision,
  builderConfig,
  builderState,
  ensurePrivateDir,
  persistState,
  targetRecord,
  writePrivateJson,
  type BuilderTargetRecord,
  type Job,
  type JobSnapshot,
  type PreparedRelease,
  type ReleaseCandidate,
} from './store';
import { resolveAuthToken } from './auth';
import { addDiskCheck, addMacArchiveToolsCheck, addNotarizationChecks, addRequiredFilesChecks, addSigningIdentityCheck, addToolChecks, executable } from './preflight-checks';
import { removeGeneratedOutput } from './fsutil';
import {
  bundledReleaseFile,
  commandExists,
  git,
  releaseChildEnv,
  runCommand,
} from './process';
import {
  bundledAssetArtifacts,
  buildReleasePlan,
  effectiveMacArch,
  validateArtifacts,
  writeArtifactPlanFile,
  writePlanFiles,
  writeTokenFile,
} from './release-plan';
import { activeBuilderTarget, ensureBuildWorkspace, safeRepoDir } from './workspace';
import { resolveBash } from '../cortex-develop-source';
import { actionsUsage, actionsUsageCheck } from './actions-usage';
import { ensureWindowsPolling, initialWindowsBuild, reusableWindowsBuild, stopWindowsWithRelease, targetBuildsWindowsInCloud, windowsBuildActive, windowsInstallCommand, windowsWorkflowState } from './windows-cloud';
import { isWindowsHost, windowsLocalChecks, windowsLocalRun } from './windows-local';
import { ensureMacosPolling, initialMacosBuild, macosBuildActive, macosWorkflowAcceptsBuilder, macosWorkflowState, reusableMacosBuild, stopMacosWithRelease, targetBuildsMacosInCloud } from './macos-cloud';
import {
  distributionTagList,
  ensureDistributionRepository,
  releaseSourceMetadata,
  remoteDefaultCommit,
  remoteTagCommit,
} from './repositories';

const MAX_TAIL_CHARS = 40_000;
const MAX_JOB_RECORDS = 20;

function secrets(): (string | null | undefined)[] {
  const auth = builderState().auth;
  return [auth?.accessToken];
}

// ── Candidate ──────────────────────────────────────────────────

export async function proposeRelease(
  kind: BumpKind = 'patch',
  target: BuilderTarget = activeBuilderTarget(),
): Promise<ReleaseCandidate> {
  const record = targetRecord(target.id);
  if (!record.selectedRepo) throw new Error('Select a repository first');
  // The running build owns the build workspace. ensureBuildWorkspace resets it
  // (`git checkout -f`, `reset --hard`, `clean -fdx`), which would delete the
  // build's own output from under it: the studio asks for the candidate whenever
  // it shows the release step, so this must never touch the disk mid-build.
  if (builderState().activeJob) {
    if (record.currentCandidate) return record.currentCandidate;
    throw new Error('A build is already running');
  }
  if (!record.distributionRepo) await ensureDistributionRepository(target, builderState().auth?.user);
  const repoDir = await ensureBuildWorkspace(record.selectedRepo);
  const tags = await distributionTagList(target);
  const commit = (await git(repoDir, ['rev-parse', 'HEAD'])).stdout.trim();
  const candidate: ReleaseCandidate = {
    repo: record.selectedRepo.fullName,
    publishRepo: record.distributionRepo!.fullName,
    private: Boolean(record.distributionRepo!.private),
    defaultBranch: record.selectedRepo.defaultBranch,
    latestTag: tags
      .map((tag) => parseTag(tag, target.release.tagPrefix))
      .filter((value): value is NonNullable<typeof value> => value !== null)
      .sort((a, b) => a.major - b.major || a.minor - b.minor || a.patch - b.patch)
      .at(-1)?.tag || null,
    tag: bumpTag(tags, kind, target.release.tagPrefix),
    commit,
    kind,
  };
  record.currentCandidate = candidate;
  return candidate;
}

// ── Preflight ──────────────────────────────────────────────────

export interface PreflightCheck {
  name: string;
  ok: boolean;
  detail: string;
  advisory?: boolean;
}

export interface PreflightResult {
  ok: boolean;
  checks: PreflightCheck[];
  candidate: ReleaseCandidate;
}


function pointerGet(obj: unknown, pointer: string): unknown {
  let cursor: unknown = obj;
  for (const segment of pointer.split('/').filter(Boolean)) {
    if (!cursor || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

/** Mirrors cortex-release-driver.sh's own identity gate check, so a mismatched
 *  or shared bundle identity is caught before anything is spawned, not after. */
function evaluateIdentityGate(target: BuilderTarget, workspace: string): { ok: boolean; detail: string } {
  if (!target.identity) return { ok: true, detail: 'this target shares its identity intentionally' };
  const gate: IdentityGate[] = target.identity.gate;
  if (gate.length === 0) return { ok: false, detail: 'the target identity gate is empty' };
  for (const entry of gate) {
    try {
      if (entry.kind === 'json') {
        const value = pointerGet(JSON.parse(fs.readFileSync(path.join(workspace, entry.file), 'utf8')), entry.pointer);
        if ('equals' in entry && value !== entry.equals) {
          return { ok: false, detail: `${entry.file}${entry.pointer} must be ${JSON.stringify(entry.equals)}` };
        }
        if ('notEquals' in entry && entry.notEquals.includes(value as string)) {
          return { ok: false, detail: `${entry.file}${entry.pointer} must not be ${JSON.stringify(value)}` };
        }
      } else {
        const content = fs.readFileSync(path.join(workspace, entry.file), 'utf8');
        if (new RegExp(entry.pattern).test(content) !== entry.mustMatch) {
          return { ok: false, detail: `${entry.file} does not match the expected pattern` };
        }
      }
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : `could not evaluate ${entry.file}` };
    }
  }
  return { ok: true, detail: `matches ${target.identity.bundleId}` };
}

/** dmg/signing are macOS-only concepts (Keychain identities, hdiutil,
 *  notarization). A target may declare them, but they're only actually
 *  available when running on a Mac. */
export function effectiveCapabilities(target: BuilderTarget): ('dmg' | 'signing')[] {
  if (process.platform !== 'darwin') return [];
  return target.preflight.capabilities;
}

export async function preflight(
  kind: BumpKind = 'patch',
  signed = false,
  buildDmg = false,
  target: BuilderTarget = activeBuilderTarget(),
  buildWindows = false,
  buildMacos = false,
): Promise<PreflightResult> {
  const state = builderState();
  const record = targetRecord(target.id);
  if (state.activeJob) throw new Error('A build is already running');
  const capabilities = effectiveCapabilities(target);
  if (buildDmg && !capabilities.includes('dmg')) {
    throw new Error(`${target.displayName} does not support a DMG installer build`);
  }
  if (signed && !capabilities.includes('signing')) {
    throw new Error(`${target.displayName} does not support signed builds`);
  }
  const candidate = await proposeRelease(kind, target);
  const workspace = safeRepoDir(record.selectedRepo!);
  const checks: PreflightCheck[] = [];
  const add = (name: string, ok: boolean, detail: string, advisory = false) => checks.push({ name, ok, detail, advisory });

  const hostPlatforms = target.preflight.hostPlatforms || ['darwin'];
  if (!hostPlatforms.includes(process.platform)) {
    add('Supported host OS', false, `${target.displayName} does not release from ${process.platform}; supported: ${hostPlatforms.join(', ')}`);
  } else if (process.platform === 'darwin') {
    add('macOS', true, `${process.platform} ${os.release()}`);
    add('Host architecture', ['arm64', 'x64'].includes(process.arch), process.arch);
    if (target.id === 'callbot') add('CallBot build support', process.arch === 'arm64', 'CallBot only builds on Apple Silicon.');
    if (target.id === 'cortex') {
      add('RAM ≥ 16 GB', os.totalmem() >= 16 * 1024 ** 3, `${Math.round(os.totalmem() / 1024 ** 3)} GB; two app builds use an 8 GB JavaScript heap`, true);
      if (process.arch === 'arm64') add('Rosetta for Intel smoke test', commandExists('/usr/bin/arch', ['-x86_64', '/usr/bin/true']), 'Install Rosetta to run the Intel bundle before publication.', true);
      else add('Apple Silicon verification', true, 'arm64 receives static architecture/manifest checks only on an Intel host.', true);
    }
    addMacArchiveToolsCheck(add);
    add('Xcode Command Line Tools', commandExists('/usr/bin/xcode-select', ['-p']), 'xcode-select');
  } else if (process.platform === 'win32') {
    // A Windows PC releases Windows only: locally with Cortex's bundled
    // release-windows-local.ps1, or on GitHub Actions when the user asked for
    // that instead (lib/builder/windows-local.ts).
    add('Windows', true, `${process.platform} ${os.release()}`);
    if (!buildWindows) for (const check of windowsLocalChecks(workspace)) add(check.name, check.ok, check.detail, check.advisory);
  } else if (buildMacos) {
    add('Windows host for the macOS cloud build', false, 'Building macOS on GitHub Actions is for releases made on a Windows PC; this computer builds macOS itself.');
  }
  add(
    'Development app identity',
    evaluateIdentityGate(target, workspace).ok,
    evaluateIdentityGate(target, workspace).detail,
  );

  addToolChecks(add, target);
  // Builder follows one job per target: a new release would drop the previous
  // release's Windows build before its installer reached that release.
  const previousWindows = record.lastJob?.windows;
  if (previousWindows && windowsBuildActive(previousWindows) && record.lastJob?.tag !== candidate.tag) {
    add('Previous Windows build finished', false, `The Windows build of ${record.lastJob!.tag} is still ${previousWindows.state}; publish again once it is done.`);
  }
  const previousMacos = record.lastJob?.macos;
  if (previousMacos && macosBuildActive(previousMacos) && record.lastJob?.tag !== candidate.tag) {
    add('Previous macOS build finished', false, `The macOS build of ${record.lastJob!.tag} is still ${previousMacos.state}; publish again once it is done.`);
  }
  let cloudWorkflowOk = false;
  if (buildMacos && process.platform === 'win32') {
    const sourceRepo = record.selectedRepo!.fullName;
    const workflow = targetBuildsMacosInCloud(target)
      ? await macosWorkflowState(sourceRepo).catch((error) => ({ ok: false, detail: redact((error as Error).message, secrets()).slice(0, 200) }))
      : { ok: false, detail: `${target.displayName} has no GitHub Actions macOS build` };
    add('macOS build on GitHub Actions', workflow.ok, workflow.detail);
    if (workflow.ok) {
      const accepts = await resolveAuthToken()
        .then((auth) => macosWorkflowAcceptsBuilder(auth.accessToken, sourceRepo, candidate.commit))
        .catch((error) => ({ ok: false, detail: redact((error as Error).message, secrets()).slice(0, 200) }));
      add('macOS workflow is current', accepts.ok, accepts.detail);
      cloudWorkflowOk = accepts.ok;
    }
  }
  if (buildWindows) {
    const workflow = targetBuildsWindowsInCloud(target)
      ? await windowsWorkflowState(record.selectedRepo!.fullName).catch((error) => ({ ok: false, detail: redact((error as Error).message, secrets()).slice(0, 200) }))
      : { ok: false, detail: `${target.displayName} has no GitHub Actions Windows build` };
    add('Windows build on GitHub Actions', workflow.ok, workflow.detail);
    cloudWorkflowOk ||= workflow.ok;
  }
  if (cloudWorkflowOk) {
    // Advisory: GitHub decides; a spending limit can still pay for the run.
    const minutes = await actionsUsage()
      .then(actionsUsageCheck)
      .catch((error) => ({ ok: true, detail: `Actions usage unavailable: ${redact((error as Error).message, secrets()).slice(0, 160)}` }));
    add('GitHub Actions minutes', minutes.ok, minutes.detail, true);
  }

  if (signed) addSigningIdentityCheck(add);

  const bundledFiles = [...target.bundledAssets.filter((asset) => asset.capability !== 'dmg').map((asset) => asset.bundledName)];
  if (buildDmg) {
    bundledFiles.push('build-installer.sh', path.join('installer', 'CortexInstaller.swift'), path.join('installer', 'runtime-preflight.sh'), path.join('assets', 'cortex_logo.png'), path.join('assets', 'icon.png'));
    add(
      'Public distribution repository for DMG (the installer downloads without a token)',
      Boolean(record.distributionRepo && !record.distributionRepo.private),
      record.distributionRepo?.fullName || record.distributionError || 'not ready',
    );
    add('Swift compiler', commandExists('/usr/bin/xcrun', ['--find', 'swiftc']), 'xcrun swiftc');
    add('DMG tools', executable(['/usr/bin/hdiutil', '/usr/bin/lipo', '/usr/bin/sips', '/usr/bin/iconutil', '/usr/bin/codesign']), 'hdiutil, lipo, sips, iconutil, codesign');
    if (signed) addNotarizationChecks(add);
  }
  for (const file of bundledFiles) {
    try {
      add(`Bundled ${file}`, Boolean(bundledReleaseFile(file)), 'Cortex application resources');
    } catch (error) {
      add(`Bundled ${file}`, false, error instanceof Error ? error.message : 'missing');
    }
  }
  addRequiredFilesChecks(add, workspace, target.preflight.requiredFiles);
  addDiskCheck(add, workspace, target.preflight.minFreeKb);

  const remoteCommit = await remoteDefaultCommit(record.selectedRepo!);
  add('Default branch unchanged', remoteCommit === candidate.commit, `${record.selectedRepo!.defaultBranch}@${remoteCommit.slice(0, 12)}`);
  const existingTagCommit = record.distributionRepo
    ? await remoteTagCommit(record.distributionRepo, candidate.tag)
    : null;
  add('Distribution repository', Boolean(record.distributionRepo), record.distributionRepo?.fullName || record.distributionError || 'not ready');
  add(
    'Release tag available',
    !existingTagCommit,
    existingTagCommit ? `already exists in ${record.distributionRepo?.fullName}` : `${record.distributionRepo?.fullName}@${candidate.tag}`,
  );

  const ok = checks.filter((check) => !check.advisory).every((check) => check.ok);
  record.preparedRelease = ok
    ? { ...candidate, workspace, checkedAt: Date.now(), remoteCommit, buildDmg }
    : null;
  bumpRevision();
  return { ok, checks, candidate };
}

// ── Jobs ───────────────────────────────────────────────────────

export function jobSnapshot(job: Job | JobSnapshot | null): JobSnapshot | null {
  if (!job) return null;
  return {
    id: job.id,
    targetId: job.targetId,
    state: job.state,
    phase: job.phase,
    repo: job.repo,
    publishRepo: job.publishRepo || null,
    tag: job.tag,
    commit: job.commit,
    startedAt: job.startedAt,
    completedAt: job.completedAt || null,
    error: job.error || null,
    tail: job.tail || '',
    result: job.result || null,
    commands: job.commands || null,
    buildDmg: Boolean(job.buildDmg),
    buildWindows: Boolean(job.buildWindows),
    ...(job.buildMacos ? { buildMacos: true } : {}),
    ...(typeof job.signed === 'boolean' ? { signed: job.signed } : {}),
    macArch: job.macArch || 'both',
    windows: job.windows || null,
    ...(job.macos ? { macos: job.macos } : {}),
    ...(job.miniappWindows ? { miniappWindows: job.miniappWindows } : {}),
      ...(job.miniappHostPlatform ? { miniappHostPlatform: job.miniappHostPlatform } : {}),
  };
}

/** Why a failed job can no longer be retried as it was, or null when it can.
 *  Read from what Builder already knows (no network): a retry rebuilds the
 *  job's own commit, so once Builder has pushed a different commit to the
 *  source repository the retry would refuse, and a new release is the way on. */
export function retryBlock(target: BuilderTarget = activeBuilderTarget()): { reason: 'source-moved'; commit: string } | null {
  const record = targetRecord(target.id);
  const job = builderState().activeJob ? null : record.lastJob;
  if (!job || !['error', 'stopped'].includes(job.state)) return null;
  const synced = record.sourceSync;
  if (synced && synced.repository === job.repo && synced.commit !== job.commit) {
    return { reason: 'source-moved', commit: synced.commit };
  }
  return null;
}

export function currentJob(target: BuilderTarget = activeBuilderTarget()): JobSnapshot | null {
  const state = builderState();
  // A release is process-global. Keep it visible even when the user switches
  // the release studio to another target, otherwise the UI would appear idle
  // while stop/preflight are still globally blocked by that running job.
  if (state.activeJob) return jobSnapshot(state.activeJob);
  return jobSnapshot(targetRecord(target.id).lastJob);
}

export function persistJob(job: Job): void {
  writePrivateJson(path.join(BUILDER_JOBS_DIR, `${job.id}.json`), { ...jobSnapshot(job), logPath: job.logPath });
  const files = fs.readdirSync(BUILDER_JOBS_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort((a, b) => fs.statSync(path.join(BUILDER_JOBS_DIR, b)).mtimeMs - fs.statSync(path.join(BUILDER_JOBS_DIR, a)).mtimeMs);
  for (const file of files.slice(MAX_JOB_RECORDS)) {
    const id = file.slice(0, -'.json'.length);
    try { fs.unlinkSync(path.join(BUILDER_JOBS_DIR, file)); } catch { /* already gone */ }
    try { fs.unlinkSync(path.join(BUILDER_JOBS_DIR, `${id}.log`)); } catch { /* already gone */ }
  }
}

export function appendJobLog(job: Job, text: string): void {
  const safe = redact(text, secrets());
  fs.appendFileSync(job.logPath, safe, { mode: 0o600 });
  securePrivateState(job.logPath, 'file');
  job.tail = `${job.tail || ''}${safe}`.slice(-MAX_TAIL_CHARS);
  bumpRevision();
}

export function parseBuilderResult(output: string): ReleaseResult {
  const marker = [...output.split(/\r?\n/)].reverse().find((line) => line.startsWith('CORTEX_BUILDER_RESULT='));
  if (!marker) throw new Error('Release completed without a Cortex Builder result');
  return JSON.parse(marker.slice('CORTEX_BUILDER_RESULT='.length)) as ReleaseResult;
}

/** Generated build output is large and reproducible; drop it once a release has
 *  been published, but never step outside the managed build workspace. */
function cleanupSuccessfulWorkspace(target: BuilderTarget, record: BuilderTargetRecord, workspace: string): string[] {
  const warnings: string[] = [];
  if (!record.selectedRepo || workspace !== safeRepoDir(record.selectedRepo)) return warnings;
  for (const relative of target.cleanupPaths) {
    const dest = path.join(workspace, relative);
    if (path.dirname(dest) !== workspace && !dest.startsWith(`${workspace}${path.sep}`)) {
      throw new Error('Refusing to clean outside the Builder workspace');
    }
    const warning = removeGeneratedOutput(dest);
    if (warning) warnings.push(warning);
  }
  return warnings;
}

async function ensureLocalTag(
  workspace: string,
  tag: string,
  commit: string,
  remoteCommit: string | null,
): Promise<void> {
  const listed = await git(workspace, ['tag', '--list', tag]);
  if (!listed.stdout.trim()) {
    await git(workspace, ['tag', tag, commit]);
    return;
  }
  const existing = (await git(workspace, ['rev-parse', `${tag}^{commit}`])).stdout.trim();
  if (existing === commit) return;
  if (remoteCommit && remoteCommit !== commit) {
    throw new Error(`Published tag ${tag} points to another commit`);
  }
  // A stopped build can leave its local tag behind before anything reaches the
  // distribution repository. Preflight already proved the remote tag is absent
  // (or retry metadata proved it belongs to this commit), so replacing only the
  // managed workspace's local tag is safe and makes the interrupted flow
  // recoverable.
  await git(workspace, ['tag', '--force', tag, commit]);
}

/** Runs the release driver twice, as two separate child processes: `build`
 *  (the workspace's own build command, no GitHub token in its environment)
 *  and `publish` (only Cortex's driver code, with the token available only as
 *  a file path). See cortex-release-driver.sh and lib/builder/release-plan.ts
 *  for why the split exists: the workspace is a clone of a repository the
 *  user chose, so its build scripts must never see a credential that can
 *  reach GitHub. */
function launchBuild(target: BuilderTarget, release: PreparedRelease, signed: boolean, buildDmg: boolean, buildWindows = false, requestedArch: MacArch = 'both', buildMacos = false): JobSnapshot {
  const macArch = effectiveMacArch(target, requestedArch);
  const state = builderState();
  const record = targetRecord(target.id);
  const selectedRepo = record.selectedRepo!;
  const distributionRepo = record.distributionRepo!;
  const releaseDriver = bundledReleaseFile('cortex-release-driver.sh');
  const windowsHost = isWindowsHost();
  const bash = resolveBash();
  if (!bash && !windowsHost) throw new Error('bash is required to run the release driver.');
  const now = Date.now();
  const id = `${now}-${target.id}-${selectedRepo.id}`;
  const job: Job = {
    id,
    targetId: target.id,
    state: 'running',
    phase: 'Building and publishing',
    repo: selectedRepo.fullName,
    publishRepo: distributionRepo.fullName,
    tag: release.tag,
    commit: release.commit,
    startedAt: now,
    completedAt: null,
    error: null,
    tail: '',
    result: null,
    commands: null,
    buildDmg,
    buildWindows,
    signed,
    macArch,
    // Started now, beside the local build, so the two run in parallel; its
    // assets join the release once the macOS publish has finished. A retry of
    // the same tag and commit keeps a Windows build that is still good.
    windows: buildWindows && targetBuildsWindowsInCloud(target)
      ? reusableWindowsBuild(record.lastJob, release.tag, release.commit) || initialWindowsBuild({
        repo: selectedRepo.fullName,
        publishRepo: distributionRepo.fullName,
        tag: release.tag,
        commit: release.commit,
      }, null, windowsHost ? { prerelease: target.release.prerelease, publishBranch: distributionRepo.defaultBranch } : undefined)
      : null,
    // A Windows PC's mirror image: macOS on GitHub Actions, beside the Windows
    // build; its apps join the release once the Windows release is published.
    ...(windowsHost && buildMacos && targetBuildsMacosInCloud(target) ? {
      buildMacos: true,
      macos: reusableMacosBuild(record.lastJob, release.tag, release.commit) || initialMacosBuild({
        repo: selectedRepo.fullName,
        publishRepo: distributionRepo.fullName,
        tag: release.tag,
        commit: release.commit,
      }, null),
    } : {}),
    logPath: path.join(BUILDER_JOBS_DIR, `${id}.log`),
  };
  ensurePrivateDir(BUILDER_JOBS_DIR);
  fs.writeFileSync(job.logPath, '', { mode: 0o600 });
  securePrivateState(job.logPath, 'file');
  state.activeJob = job;
  record.lastJob = jobSnapshot(job);
  bumpRevision();
  if (job.windows) ensureWindowsPolling(true);
  if (job.macos) ensureMacosPolling(true);

  const plan = buildReleasePlan({
    target,
    workspace: release.workspace,
    tag: release.tag,
    commit: release.commit,
    sourceRepo: selectedRepo.fullName,
    publishRepo: distributionRepo.fullName,
    publishTarget: distributionRepo.defaultBranch,
    signed,
    buildDmg,
    macArch,
  });
  const planFiles = writePlanFiles(plan);
  const onData = (chunkStore: { value: string }) => (_kind: 'stdout' | 'stderr', chunk: string) => {
    chunkStore.value += chunk;
    const phase = chunk.match(/CORTEX_BUILDER_PHASE=([^\r\n]+)/)?.[1];
    if (phase) job.phase = phase.trim().slice(0, 120);
    appendJobLog(job, chunk);
  };

  /** macOS host: the split build/publish bash driver. */
  const macRelease = async (): Promise<ReleaseResult> => {
      // ── Build: the workspace's own build command runs here. Its environment
      // carries no GitHub credential.
      const buildOutput = { value: '' };
      await runCommand(bash!, [releaseDriver, 'build', planFiles.planPath], {
        cwd: release.workspace,
        env: {
          ...releaseChildEnv(),
          CORTEX_SIGNING_DIR: builderConfig().signingDirectory || '',
        },
        detached: true,
        onSpawn(child) {
          job.child = child;
        },
        onData: onData(buildOutput),
      });
      if (!/CORTEX_BUILDER_BUILD_OK=1/.test(buildOutput.value)) {
        throw new Error('The build phase finished without confirming success');
      }

      // ── Validate before the token exists on disk. Only artifacts the
      // compiled-in target manifest already named can reach the publish phase.
      job.phase = 'Verifying build output';
      const artifacts = [
        ...validateArtifacts(target, release.workspace, buildDmg, macArch),
        ...bundledAssetArtifacts(target),
      ];
      const artifactPlanPath = writeArtifactPlanFile(planFiles.dir, artifacts);
      // Resolve again: a gh login can change while a long build runs.
      const token = (await resolveAuthToken()).accessToken;
      if (!token) throw new Error('GitHub is no longer connected');
      const tokenPath = writeTokenFile(planFiles.dir, token);

      // ── Publish: only Cortex's driver code runs here.
      const publishOutput = { value: '' };
      await runCommand(bash!, [releaseDriver, 'publish', planFiles.planPath, artifactPlanPath], {
        cwd: release.workspace,
        env: {
          ...releaseChildEnv(),
          CORTEX_BUILDER_TOKEN_FILE: tokenPath,
        },
        detached: true,
        onSpawn(child) {
          job.child = child;
        },
        onData: onData(publishOutput),
      });
      return parseBuilderResult(publishOutput.value);
  };

  /** Windows host, local build: Cortex's bundled release-windows-local.ps1. */
  const windowsLocalRelease = async (): Promise<ReleaseResult> => {
    const token = (await resolveAuthToken()).accessToken;
    if (!token) throw new Error('GitHub is no longer connected');
    const run = windowsLocalRun({
      target,
      workspace: release.workspace,
      tag: release.tag,
      sourceRepo: selectedRepo.fullName,
      publishRepo: distributionRepo.fullName,
      publishTarget: distributionRepo.defaultBranch,
      token,
    });
    const output = { value: '' };
    await runCommand(run.command, run.args, {
      cwd: release.workspace,
      env: run.env,
      detached: true,
      onSpawn(child) {
        job.child = child;
      },
      onData: onData(output),
    });
    return parseBuilderResult(output.value);
  };

  /** Windows host, GitHub Actions instead of a local build (windows-cloud.ts). */
  const cloudOnlyRelease = async (): Promise<ReleaseResult> => {
    job.phase = 'Building Windows on GitHub Actions';
    for (;;) {
      if (job.stopping) throw new Error('Stopped');
      const windows = job.windows;
      if (!windows) throw new Error('The Windows build was not started');
      if (windows.state === 'completed') break;
      if (['failed', 'quota', 'unavailable', 'canceled'].includes(windows.state)) throw new Error(windows.detail || 'The Windows build failed');
      job.phase = windows.detail?.slice(0, 120) || job.phase;
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
    return {
      repo: distributionRepo.fullName,
      sourceRepo: selectedRepo.fullName,
      tag: release.tag,
      commit: release.commit,
      private: Boolean(distributionRepo.private),
      releaseUrl: `https://github.com/${distributionRepo.fullName}/releases/tag/${release.tag}`,
      assets: {},
    };
  };

  (async () => {
    try {
      const raw = !windowsHost ? await macRelease() : job.windows?.createsRelease ? await cloudOnlyRelease() : await windowsLocalRelease();
      const result = withPublishedAssetUrls(raw);
      job.phase = 'Cleaning generated build output';
      // The release is already public here, so leftover output is only logged.
      for (const warning of cleanupSuccessfulWorkspace(target, record, release.workspace)) {
        appendJobLog(job, `\n${warning}; the release is published, remove it by hand if you need the space.\n`);
      }
      job.state = 'completed';
      job.phase = 'Release published';
      job.completedAt = Date.now();
      job.result = result as unknown as Record<string, unknown>;
      job.commands = windowsHost
        ? (result.private ? null : { pinned: windowsInstallCommand(result.repo, result.tag), note: 'This command installs the exact build shown above.' })
        : installCommands(result, {
          tagPrefix: target.release.tagPrefix,
          publicRepoEnv: target.release.install.publicRepoEnv,
          sourceRepoEnv: target.release.install.sourceRepoEnv,
          versionEnv: target.release.install.versionEnv,
          assetName: target.release.install.assetName,
        });
      // Only App Store products for THIS target's productId may ever read
      // this, and only once the user separately opts in — see
      // lib/builder/product-channel.ts and lib/builder/store.ts:setUseOwnBuild.
      record.lastPublished = { repo: result.repo, tag: result.tag, at: Date.now() };
      persistState();
      persistJob(job);
    } catch (error) {
      job.state = job.stopping ? 'stopped' : 'error';
      job.phase = job.stopping ? 'Stopped' : 'Build failed';
      job.completedAt = Date.now();
      job.error = redact((error as Error).message, secrets());
      appendJobLog(job, `\n${job.error}\n`);
      persistJob(job);
    } finally {
      planFiles.cleanup();
      job.child = null;
      state.activeJob = null;
      record.preparedRelease = null;
      record.lastJob = jobSnapshot(job);
      bumpRevision();
    }
    // A finished cloud run was waiting for this release to exist.
    if (job.windows) ensureWindowsPolling(true);
    if (job.macos) ensureMacosPolling(true);
  })();

  return jobSnapshot(job)!;
}

export async function startBuild(
  kind: BumpKind = 'patch',
  signed = false,
  buildDmg = false,
  target: BuilderTarget = activeBuilderTarget(),
  buildWindows = false,
  macArch: MacArch = 'both',
  buildMacos = false,
): Promise<JobSnapshot> {
  const state = builderState();
  const record = targetRecord(target.id);
  if (state.activeJob) throw new Error('A build is already running');
  if (!record.distributionRepo) await ensureDistributionRepository(target, state.auth?.user);
  const checked = await preflight(isBumpKind(kind) ? kind : 'patch', signed, buildDmg, target, buildWindows, buildMacos);
  if (!checked.ok || !record.preparedRelease) throw new Error('Preflight failed');
  const latestRemote = await remoteDefaultCommit(record.selectedRepo!);
  if (latestRemote !== record.preparedRelease.commit) {
    throw new Error('The default branch changed after preflight. Run preflight again.');
  }
  await ensureLocalTag(
    record.preparedRelease.workspace,
    record.preparedRelease.tag,
    record.preparedRelease.commit,
    record.preparedRelease.remoteCommit ?? null,
  );
  return launchBuild(target, record.preparedRelease, signed, buildDmg, buildWindows, macArch, buildMacos);
}

export async function retryBuild(
  signed = false,
  buildDmg = false,
  target: BuilderTarget = activeBuilderTarget(),
  buildWindows = false,
  macArch: MacArch = 'both',
  buildMacos = false,
): Promise<JobSnapshot> {
  const state = builderState();
  const record = targetRecord(target.id);
  if (state.activeJob) throw new Error('A build is already running');
  const lastJob = record.lastJob;
  if (!lastJob || !['error', 'stopped'].includes(lastJob.state)) {
    throw new Error('There is no failed build to retry');
  }
  if (!record.selectedRepo || record.selectedRepo.fullName !== lastJob.repo) {
    throw new Error('Select the original build repository before retrying');
  }
  if (!record.distributionRepo) await ensureDistributionRepository(target, state.auth?.user);
  if (lastJob.publishRepo && lastJob.publishRepo !== record.distributionRepo!.fullName) {
    throw new Error('The distribution repository changed after this build');
  }
  const workspace = await ensureBuildWorkspace(record.selectedRepo);
  const commit = (await git(workspace, ['rev-parse', 'HEAD'])).stdout.trim();
  if (commit !== lastJob.commit) {
    const error = new Error(`${record.selectedRepo.fullName} now has a newer commit (${commit.slice(0, 7)}) than this build (${lastJob.commit.slice(0, 7)}). Start a new release from it instead.`) as Error & { code?: string };
    error.code = 'SOURCE_MOVED';
    throw error;
  }
  const tag = parseTag(lastJob.tag, target.release.tagPrefix)?.tag;
  if (!tag) throw new Error('The failed job has an invalid tag');
  const metadata = await releaseSourceMetadata(record.distributionRepo!, tag);
  if (metadata && (metadata.sourceRepo !== record.selectedRepo.fullName || metadata.sourceCommit !== commit)) {
    throw new Error('The existing release belongs to another source repository or commit');
  }
  const remoteCommit = await remoteTagCommit(record.distributionRepo!, tag);
  if (remoteCommit && !metadata) {
    throw new Error('The distribution tag exists without compatible Cortex Builder source metadata');
  }
  await ensureLocalTag(workspace, tag, commit, remoteCommit);
  record.preparedRelease = {
    repo: record.selectedRepo.fullName,
    publishRepo: record.distributionRepo!.fullName,
    private: Boolean(record.distributionRepo!.private),
    defaultBranch: record.selectedRepo.defaultBranch,
    latestTag: null,
    workspace,
    tag,
    commit,
    kind: 'retry',
    remoteCommit,
    buildDmg,
  };
  return launchBuild(target, record.preparedRelease, signed, buildDmg, buildWindows, macArch, buildMacos);
}

/** Stop stops the whole release: the local build and, with it, the cloud
 *  builds on GitHub Actions (its run is cancelled so it stops using minutes). */
export async function stopBuild(): Promise<{ stopped: boolean }> {
  const state = builderState();
  const job = state.activeJob;
  if (job?.windows) await stopWindowsWithRelease(job.targetId);
  if (job?.macos) await stopMacosWithRelease(job.targetId);
  // A Windows-only Actions release has no local process: stop following it.
  if (job && !job.child?.pid && job.windows?.createsRelease) {
    job.stopping = true;
    return { stopped: true };
  }
  if (!job?.child?.pid) return { stopped: false };
  job.stopping = true;
  try {
    process.kill(-job.child.pid, 'SIGTERM');
  } catch {
    job.child.kill('SIGTERM');
  }
  const pid = job.child.pid;
  setTimeout(() => {
    if (state.activeJob?.id !== job.id) return;
    try { process.kill(-pid, 'SIGKILL'); } catch { /* already exited */ }
  }, 5_000).unref();
  return { stopped: true };
}

export function jobLogPath(id: string): string {
  const target = path.join(BUILDER_JOBS_DIR, `${id}.log`);
  if (path.dirname(target) !== BUILDER_JOBS_DIR) throw new Error('Invalid job id');
  if (!fs.existsSync(target)) throw new Error('This job has no log file');
  return target;
}

export { activeTargetRecord };

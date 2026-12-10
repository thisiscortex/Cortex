// The release job of a mini app: the same two-phase driver as every Builder
// release (cortex-release-driver.sh build, then publish), run on the target
// built in target.ts. The build phase runs the kit's fixed dist:mac recipe with
// no GitHub token in its environment; Node validates what it produced against
// the names the target declared; only then does the publish phase get the token,
// as a file path. The Windows installer joins the same release from GitHub
// Actions (windows-cloud.ts).

import fs from 'node:fs';
import path from 'node:path';
import { BUILDER_JOBS_DIR } from '../../paths';
import { securePrivateState } from '../../private-state';
import { resolveBash } from '../../cortex-develop-source';
import { installCommands, redact, withPublishedAssetUrls } from '../core';
import { resolveAuthToken } from '../auth';
import { bundledReleaseFile, releaseChildEnv, runCommand } from '../process';
import { appendJobLog, jobSnapshot, parseBuilderResult, persistJob } from '../release';
import { buildReleasePlan, bundledAssetArtifacts, toDriverPath, validateArtifacts, writeArtifactPlanFile, writePlanFiles, writeTokenFile } from '../release-plan';
import { builderState, bumpRevision, ensurePrivateDir, persistState, type Job, type JobSnapshot } from '../store';
import { MINI_APP_TAG_PREFIX, macArches } from './target';
import { checkBuiltMiniApp, checkBuiltWindowsMiniApp } from './smoke';
import { stopWindowsMiniApp, windowsMiniAppEnv } from './windows-local';
import { miniAppKitIdentity } from './kit';
import { buildStorePackage } from './store/package';
import { prepareMiniAppWorkspace } from './source';
import { preflightMiniApp, targetFor, miniAppContext, DEFAULT_RELEASE_OPTIONS, type MiniAppReleaseOptions } from './sync';
import { builderConfig } from '../store';
import {
  ensureMiniAppWindowsPolling,
  initialMiniAppWindows,
  startMiniAppWindows,
  stopMiniAppWindowsWithRelease,
  miniAppWindowsInstallCommand,
} from './windows-cloud';

declare global {
  // eslint-disable-next-line no-var
  var __cortexMiniAppRuns: Map<string, Job> | undefined;
}

function runs(): Map<string, Job> {
  return (globalThis.__cortexMiniAppRuns ||= new Map());
}

export function miniAppReleaseState(key: unknown) {
  const { record, targetId, kit } = miniAppContext(key);
  const live = runs().get(targetId);
  return {
    job: jobSnapshot(live ?? record.lastJob),
    repo: record.selectedRepo?.fullName ?? null,
    synced: record.sourceSync?.commit ?? null,
    arch: process.arch,
    platform: process.platform,
    runtime: kit.runtime ?? 'electron',
  };
}

/** Preflights, tags and starts the release. Returns at once; the job reports through miniAppReleaseState. */
export async function startMiniAppRelease(key: unknown, options: MiniAppReleaseOptions = DEFAULT_RELEASE_OPTIONS): Promise<JobSnapshot> {
  const { buildWindows, signed, macArch, storePackage } = options;
  const windowsHost = process.platform === 'win32';
  const checked = await preflightMiniApp(key, options);
  const { context, candidate } = checked;
  const { targetId, record } = context;
  if (!checked.ok) throw Object.assign(new Error('Preflight failed'), { code: 'MINI_APP_PREFLIGHT', checks: checked.checks });
  if (runs().has(targetId) || builderState().activeJob) throw new Error('A build is already running');
  const bash = resolveBash();
  if (!bash) throw new Error('bash is required to run the release driver.');
  const repo = record.selectedRepo!;
  const version = candidate.tag.slice(MINI_APP_TAG_PREFIX.length);
  const runtime = context.kit.runtime ?? 'electron';
  const target = targetFor(context, version, macArch);
  const workspace = await prepareMiniAppWorkspace(targetId, context.source.path, candidate.commit, candidate.tag);

  const now = Date.now();
  const job: Job = {
    id: `${now}-${targetId}`,
    targetId,
    state: 'running',
    phase: 'Building and publishing',
    repo: repo.fullName,
    publishRepo: repo.fullName,
    tag: candidate.tag,
    commit: candidate.commit,
    startedAt: now,
    completedAt: null,
    error: null,
    tail: '',
    result: null,
    commands: null,
    buildDmg: false,
    buildWindows: windowsHost || buildWindows,
    miniappHostPlatform: windowsHost ? 'win32' : 'darwin',
    macArch,
    signed,
    miniappWindows: buildWindows && !windowsHost
      ? initialMiniAppWindows({ repo: repo.fullName, publishRepo: repo.fullName, tag: candidate.tag, commit: candidate.commit }, null)
      : null,
    logPath: path.join(BUILDER_JOBS_DIR, `${now}-${targetId}.log`),
  };
  ensurePrivateDir(BUILDER_JOBS_DIR);
  fs.writeFileSync(job.logPath, '', { mode: 0o600 });
  securePrivateState(job.logPath, 'file');
  runs().set(targetId, job);
  record.lastJob = job;
  bumpRevision();
  if (job.miniappWindows) ensureMiniAppWindowsPolling(true);

  const plan = buildReleasePlan({
    target, workspace, tag: candidate.tag, commit: candidate.commit, sourceRepo: repo.fullName,
    publishRepo: repo.fullName, publishTarget: repo.defaultBranch, signed, buildDmg: false, macArch,
  });
  const planFiles = writePlanFiles(plan);
  const driver = bundledReleaseFile('cortex-release-driver.sh');
  const output = (store: { value: string }) => (_kind: 'stdout' | 'stderr', chunk: string) => {
    store.value += chunk;
    const phase = chunk.match(/CORTEX_BUILDER_PHASE=([^\r\n]+)/)?.[1];
    if (phase) job.phase = phase.trim().slice(0, 120);
    appendJobLog(job, chunk);
  };
  const spawnOptions = (extra: Record<string, string>, sink: { value: string }) => ({
    cwd: workspace,
    env: { ...(windowsHost ? windowsMiniAppEnv(runtime) : releaseChildEnv()), ...extra },
    detached: true,
    onSpawn(child: Job['child']) { job.child = child; },
    onData: output(sink),
  });

  void (async () => {
    try {
      const built = { value: '' };
      await runCommand(bash, [toDriverPath(driver), 'build', toDriverPath(planFiles.planPath)], spawnOptions(signed ? { CORTEX_SIGNING_DIR: builderConfig().signingDirectory || '' } : {}, built));
      job.child = null;
      if (!/CORTEX_BUILDER_BUILD_OK=1/.test(built.value)) throw new Error('The build phase finished without confirming success');
      job.phase = 'Verifying build output';
      const artifacts = [...validateArtifacts(target, workspace, false, macArch), ...bundledAssetArtifacts(target)];
      job.phase = 'Checking the built app';
      const smokeOptions = {
        onSpawn(child) { job.child = child; },
        log: (line: string) => appendJobLog(job, `${line}\n`),
        runtime,
      } satisfies Parameters<typeof checkBuiltMiniApp>[2];
      if (windowsHost) await checkBuiltWindowsMiniApp(workspace, miniAppKitIdentity(context.kit).productName, smokeOptions);
      else await checkBuiltMiniApp(workspace, macArches(macArch), smokeOptions);
      job.child = null;
      if (storePackage) {
        job.phase = 'Packaging for the Cortex App Store';
        const store = await buildStorePackage({
          workspace, slug: context.slug, productName: miniAppKitIdentity(context.kit).productName, repo: repo.fullName,
          tag: candidate.tag, version, commit: candidate.commit, arches: macArches(macArch), runtime,
        });
        appendJobLog(job, `App Store package: ${store.release.id} ${store.release.version} (${store.release.signing})\n`);
        artifacts.push(...store.artifacts);
      }
      const artifactPlan = writeArtifactPlanFile(planFiles.dir, artifacts);
      if (job.stopping) throw new Error('Stopped before publishing');
      const token = (await resolveAuthToken()).accessToken;
      if (!token) throw new Error('GitHub is no longer connected');
      const tokenPath = writeTokenFile(planFiles.dir, token);
      const published = { value: '' };
      await runCommand(bash, [toDriverPath(driver), 'publish', toDriverPath(planFiles.planPath), toDriverPath(artifactPlan)], spawnOptions({ CORTEX_BUILDER_TOKEN_FILE: toDriverPath(tokenPath) }, published));
      job.child = null;
      const result = withPublishedAssetUrls(parseBuilderResult(published.value));
      job.result = result as unknown as Record<string, unknown>;
      job.commands = windowsHost ? {
        pinned: result.private ? '' : miniAppWindowsInstallCommand(result.repo, result.tag),
        note: result.private ? 'Download the installer while signed in to GitHub.' : 'Installs this exact Windows version from the published release.',
      } : installCommands(result, {
        tagPrefix: target.release.tagPrefix,
        publicRepoEnv: target.release.install.publicRepoEnv,
        sourceRepoEnv: target.release.install.sourceRepoEnv,
        versionEnv: target.release.install.versionEnv,
        assetName: target.release.install.assetName,
      });
      job.state = 'completed';
      job.phase = 'Release published';
      job.completedAt = Date.now();
      record.lastPublished = { repo: repo.fullName, tag: candidate.tag, at: Date.now() };
      persistState();
      persistJob(job);
    } catch (error) {
      job.state = job.stopping ? 'stopped' : 'error';
      job.phase = job.stopping ? 'Stopped' : 'Build failed';
      job.completedAt = Date.now();
      job.error = redact((error as Error).message, [builderState().auth?.accessToken]);
      appendJobLog(job, `\n${job.error}\n`);
      persistJob(job);
    } finally {
      planFiles.cleanup();
      fs.rmSync(workspace, { recursive: true, force: true });
      job.child = null;
      runs().delete(targetId);
      record.lastJob = jobSnapshot(job);
      bumpRevision();
      if (job.miniappWindows) ensureMiniAppWindowsPolling(true);
    }
  })();

  return jobSnapshot(job)!;
}

/** Stops the release: the local build and, with it, the Windows run on GitHub. */
export async function stopMiniAppRelease(key: unknown): Promise<{ stopped: boolean }> {
  const { targetId, record } = miniAppContext(key);
  const job = runs().get(targetId);
  // A Windows run can outlive the local release (it finishes after the DMG is published).
  const windows = (job ?? record.lastJob)?.miniappWindows;
  if (windows) await stopMiniAppWindowsWithRelease(targetId);
  if (!job?.child?.pid) return { stopped: Boolean(windows) };
  job.stopping = true;
  if (process.platform === 'win32') {
    await stopWindowsMiniApp(job.child as import('node:child_process').ChildProcess);
    return { stopped: true };
  }
  try { process.kill(-job.child.pid, 'SIGTERM'); } catch { job.child.kill('SIGTERM'); }
  const pid = job.child.pid;
  setTimeout(() => { try { process.kill(-pid, 'SIGKILL'); } catch { /* already exited */ } }, 5_000).unref();
  return { stopped: true };
}

/** "Retry Windows installer" after the macOS release is published. */
export function retryMiniAppWindows(key: unknown): JobSnapshot | null {
  if (process.platform === 'win32') throw new Error('This PC builds the Windows installer locally. Start a new release instead of dispatching a second Windows cloud build.');
  const context = miniAppContext(key);
  startMiniAppWindows(targetFor(context));
  return jobSnapshot(runs().get(context.targetId) ?? context.record.lastJob);
}

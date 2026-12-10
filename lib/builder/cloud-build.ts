// The GitHub Actions half of a Builder release, for one platform.
//
// The host builds its own platform locally (a Mac builds macOS, a Windows PC
// builds Windows). When the user opts in to the other platform (off by default,
// because it uses their Actions minutes), Builder dispatches that platform's
// workflow — which the source sync put in the user's source repository — as
// soon as the confirmed local build starts, so both build in parallel. It
// follows that run and, once the local release is published, copies the built
// assets into the same distribution release. When the account has no minutes
// left (or Actions is off) the cloud half is reported as skipped and the local
// release stands on its own.
//
// lib/builder/windows-cloud.ts (Windows from a Mac, or a Windows PC that builds
// on Actions only) and lib/builder/macos-cloud.ts (macOS from a Windows PC)
// each describe their platform with a CloudBuildSpec; this module is the one
// engine both run on. Progress lives on the job record (`windows` / `macos`),
// is advanced by a poller in this process, and is persisted with the job so a
// restart resumes it.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { BUILDER_JOBS_DIR } from '../paths';
import { githubRequest } from './http';
import { redact } from './core';
import { resolveAuthToken } from './auth';
import { runCommand } from './process';
import { BUILDER_TARGETS } from './targets';
import { isMiniAppTargetId } from './miniapps/target-id';
import { builderState, bumpRevision, readJsonFile, targetRecord, writePrivateJson, type JobSnapshot } from './store';
import type { BuilderTarget } from './target-types';

const POLL_MS = 20_000;
/** Tries at copying the built assets into the release before giving up. */
const MAX_PUBLISH_ATTEMPTS = 4;
/** A dispatched run that never shows up was not accepted by GitHub. */
const RUN_APPEAR_TIMEOUT_MS = 10 * 60_000;
/** Annotation text GitHub uses when a job could not start for billing reasons. */
const QUOTA_PATTERN = /spending limit|billing|payment|included minutes|minutes quota|quota|account is locked/i;

export type CloudPlatform = 'windows' | 'macos' | 'miniappWindows';

export type CloudBuildState =
  | 'unavailable'
  | 'dispatching'
  | 'queued'
  | 'running'
  | 'publishing'
  | 'completed'
  | 'failed'
  | 'quota'
  /** The user cancelled it from the release studio. */
  | 'canceled';

export interface CloudBuildAsset {
  name: string;
  url: string;
  size: number;
}

export interface CloudBuild {
  state: CloudBuildState;
  /** One sentence for the user: why it is skipped, what failed, what it waits on. */
  detail: string | null;
  sourceRepo: string;
  publishRepo: string;
  tag: string;
  commit: string;
  dispatchedAt: number | null;
  runId: number | null;
  runUrl: string | null;
  assets: CloudBuildAsset[];
  /** Install one-liner for this build (public releases only). */
  command: string | null;
  /** Windows host building on Actions instead of locally: no local build
   *  creates the distribution release, so this build does. */
  createsRelease?: boolean;
  prerelease?: boolean;
  publishBranch?: string;
  /** The run succeeded: only copying its assets into the release is left, so
   *  a retry copies again instead of building again. */
  built?: boolean;
  /** Copy attempts so far; a dropped connection is retried a few times. */
  publishAttempts?: number;
  /** Stopped before GitHub created the run: the poller cancels the run once
   *  it appears, so a stopped release never leaves a build using minutes. */
  cancelPending?: boolean;
  updatedAt: number;
}

export interface CloudBuildSpec {
  platform: CloudPlatform;
  /** The job flag recording that the release asked for this build. */
  optionKey: 'buildWindows' | 'buildMacos' | 'buildMiniappWindows';
  /** 'Windows' / 'macOS'. */
  label: string;
  /** The platform the host builds locally, whose release this one joins. */
  localLabel: string;
  /** What the copied assets are, for the user ("Windows installer"). */
  assetNoun: string;
  /** The only workflow this platform may dispatch (one of Builder's templates). */
  workflowFile: string;
  /** Builder-owned tag prefix the run is pinned with; never a release.yml trigger. */
  pinPrefix: string;
  runningDetail: string;
  /** workflow_dispatch inputs. */
  dispatchInputs: (build: CloudBuild, pinRef: string) => Record<string, string>;
  /** The source-repository release the run publishes its assets to. */
  sourceReleaseTag: (build: CloudBuild, pinRef: string) => string;
  isAsset: (name: string) => boolean;
  /** An asset that must be built and must reach the release. */
  requiredAsset: RegExp;
  /** Assets copied only when the release does not have them yet. */
  onlyWhenMissing?: (name: string) => boolean;
  installCommand: (build: CloudBuild, target: BuilderTarget) => string | null;
  /** Runs right before the dispatch (after the pin tag is in place). */
  beforeDispatch?: (token: string, build: CloudBuild, pinRef: string) => Promise<void>;
}

const TERMINAL: CloudBuildState[] = ['unavailable', 'completed', 'failed', 'quota', 'canceled'];

export function cloudBuildActive(build: CloudBuild | null | undefined): boolean {
  return Boolean(build && !TERMINAL.includes(build.state));
}

/** Only targets whose source sync installs Builder's CI workflows build on GitHub. */
export function targetBuildsInCloud(target: BuilderTarget): boolean {
  return target.id === 'cortex' || isMiniAppTargetId(target.id);
}

/** Every record a cloud build can belong to: the compiled-in targets and the
 *  mini apps Builder has packaged (their records are created on demand). */
function cloudTargetIds(): string[] {
  return [...BUILDER_TARGETS.map((target) => target.id), ...Object.keys(builderState().targets).filter(isMiniAppTargetId)];
}

export function pinRefFor(spec: Pick<CloudBuildSpec, 'pinPrefix'>, tag: string): string {
  return `${spec.pinPrefix}/${tag}`;
}

// ── Job record ──────────────────────────────────────────────────

/** The running job while the local build is still going (its snapshot in
 *  lastJob is a copy that the build overwrites when it ends), else the last one. */
function lastJob(targetId: string): JobSnapshot | null {
  const active = builderState().activeJob;
  if (active && active.targetId === targetId) return active;
  return targetRecord(targetId).lastJob;
}

function errorText(error: unknown, token?: string): string {
  return redact(String((error as Error)?.message || error), [token]).replace(/\s+/g, ' ').slice(0, 300);
}

function tagPath(tag: string): string {
  return tag.split('/').map(encodeURIComponent).join('/');
}

function tagRefUrl(repo: string, tag: string): string {
  return `https://api.github.com/repos/${repo}/git/ref/tags/${tagPath(tag)}`;
}

/** The commit a tag names in `repo`, or null when the tag does not exist. */
async function tagCommit(token: string, repo: string, tag: string): Promise<string | null> {
  const ref = await githubRequest<{ object?: { sha?: string; type?: string } }>(tagRefUrl(repo, tag), { allowStatuses: [404] }, token);
  if (ref.status !== 200 || !ref.body?.object?.sha) return null;
  if (ref.body.object.type !== 'tag') return ref.body.object.sha;
  const annotated = await githubRequest<{ object?: { sha?: string } }>(
    `https://api.github.com/repos/${repo}/git/tags/${ref.body.object.sha}`,
    {},
    token,
  );
  return annotated.body?.object?.sha || ref.body.object.sha;
}

interface ReleaseAsset {
  id: number;
  name: string;
  size: number;
  /** `starter` is an upload that never finished; it blocks a new one of the same name. */
  state?: string;
  browser_download_url: string;
}

export interface Release {
  id: number;
  tag_name?: string;
  assets?: ReleaseAsset[];
}

/** A release by tag. A Builder pin tag has a `/`, which the by-tag endpoint
 *  does not route reliably, so those are found in the newest releases. */
export async function releaseByTag(token: string, repo: string, tag: string): Promise<Release | null> {
  if (tag.includes('/')) {
    const listed = await githubRequest<Release[]>(`https://api.github.com/repos/${repo}/releases?per_page=100`, {}, token);
    return (Array.isArray(listed.body) ? listed.body : []).find((release) => release.tag_name === tag) || null;
  }
  const response = await githubRequest<Release>(
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    { allowStatuses: [404] },
    token,
  );
  return response.status === 200 ? response.body : null;
}

interface WorkflowRun {
  id: number;
  html_url: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  head_sha: string;
  event: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexBuilderCloudPollers: Partial<Record<CloudPlatform, { timer: NodeJS.Timeout | null; busy: boolean }>> | undefined;
}

export interface CloudBuildEngine {
  initial: (
    job: Pick<JobSnapshot, 'repo' | 'publishRepo' | 'tag' | 'commit'>,
    result: { repo?: unknown } | null,
    createsRelease?: { prerelease: boolean; publishBranch: string },
  ) => CloudBuild;
  reusable: (previous: JobSnapshot | null | undefined, tag: string, commit: string) => CloudBuild | null;
  workflowState: (repo: string) => Promise<{ ok: boolean; detail: string }>;
  advance: () => Promise<void>;
  ensurePolling: (immediate?: boolean) => void;
  cancel: (target: BuilderTarget) => Promise<CloudBuild>;
  stopWithRelease: (targetId: string) => Promise<void>;
  start: (target: BuilderTarget) => CloudBuild | null;
}

export function createCloudBuildEngine(spec: CloudBuildSpec): CloudBuildEngine {
  const { label, localLabel, assetNoun } = spec;
  const scope = `cortex-builder.${spec.platform}`;
  const event = (name: string) => `builder.${spec.platform}.${name}`;
  const buildOf = (job: JobSnapshot | null | undefined) => job?.[spec.platform] ?? null;
  const skippedForQuota = `GitHub Actions has no minutes left for this account, so the ${assetNoun} was skipped. The ${localLabel} release is complete.`;

  function initial(
    job: Pick<JobSnapshot, 'repo' | 'publishRepo' | 'tag' | 'commit'>,
    result: { repo?: unknown } | null,
    createsRelease?: { prerelease: boolean; publishBranch: string },
  ): CloudBuild {
    return {
      ...(createsRelease ? { createsRelease: true, prerelease: createsRelease.prerelease, publishBranch: createsRelease.publishBranch } : {}),
      state: 'dispatching',
      detail: `Starting the ${label} build on GitHub Actions…`,
      sourceRepo: job.repo,
      publishRepo: String(result?.repo || job.publishRepo || ''),
      tag: job.tag,
      commit: job.commit,
      dispatchedAt: null,
      runId: null,
      runUrl: null,
      assets: [],
      command: null,
      updatedAt: Date.now(),
    };
  }

  /** A retry of the same tag and commit keeps a cloud build that is still good. */
  function reusable(previous: JobSnapshot | null | undefined, tag: string, commit: string): CloudBuild | null {
    const build = buildOf(previous);
    if (!build || build.tag !== tag || build.commit !== commit) return null;
    if (!['dispatching', 'queued', 'running', 'publishing'].includes(build.state)) return null;
    return { ...build, updatedAt: Date.now() };
  }

  function save(targetId: string, patch: Partial<CloudBuild>): CloudBuild | null {
    const job = lastJob(targetId);
    const current = buildOf(job);
    if (!job || !current) return null;
    // A poll or dispatch that was already in flight when the user cancelled must
    // not bring the build back to life; its run id and dispatch time still count,
    // so a pending cancel can find the run.
    if (current.state === 'canceled' && patch.state !== 'canceled') {
      const { state: _state, detail: _detail, ...rest } = patch;
      patch = rest;
    }
    const next = { ...current, ...patch, updatedAt: Date.now() };
    job[spec.platform] = next;
    const file = path.join(BUILDER_JOBS_DIR, `${job.id}.json`);
    const stored = readJsonFile<Record<string, unknown> | null>(file, null);
    if (stored) writePrivateJson(file, { ...stored, [spec.platform]: next });
    bumpRevision();
    return next;
  }

  // ── Dispatch ──────────────────────────────────────────────────

  /** For the safety check: can this source repository run the cloud build? */
  async function workflowState(repo: string): Promise<{ ok: boolean; detail: string }> {
    const auth = await resolveAuthToken();
    const workflow = await githubRequest<{ state?: string }>(
      `https://api.github.com/repos/${repo}/actions/workflows/${spec.workflowFile}`,
      { allowStatuses: [403, 404] },
      auth.accessToken,
    );
    if (workflow.status !== 200) {
      return { ok: false, detail: `${repo} has no ${spec.workflowFile}: sync the source with a GitHub login that has the "workflow" permission` };
    }
    if (workflow.body?.state && workflow.body.state !== 'active') {
      return { ok: false, detail: `${spec.workflowFile} is ${workflow.body.state.replace(/_/g, ' ')} in ${repo}` };
    }
    return { ok: true, detail: `${repo} · ${spec.workflowFile} · uses your Actions minutes` };
  }

  /**
   * Points Builder's own pin tag (`<pinPrefix>/<release tag>`) at `commit`.
   * An earlier attempt at the same version leaves the pin on its commit when it
   * fails before publishing, and the retry builds a newer commit; the pin then
   * moves with it. It never moves once the release tag is published at another
   * commit: the cloud assets must come from the commit that release names.
   */
  async function ensureSourceTag(token: string, repo: string, tag: string, commit: string, release: { repo: string; tag: string }): Promise<void> {
    const existing = await githubRequest<{ object?: { sha?: string; type?: string } }>(tagRefUrl(repo, tag), { allowStatuses: [404] }, token);
    if (existing.status === 200) {
      const sha = existing.body?.object?.sha;
      if (existing.body?.object?.type === 'commit' && sha && sha !== commit) {
        const published = await tagCommit(token, release.repo, release.tag);
        if (published && published !== commit) {
          throw new Error(`Tag ${tag} in ${repo} points to another commit (${sha.slice(0, 12)}), and ${release.tag} is already published from it`);
        }
        await githubRequest(
          `https://api.github.com/repos/${repo}/git/refs/tags/${tagPath(tag)}`,
          { method: 'PATCH', body: JSON.stringify({ sha: commit, force: true }) },
          token,
        );
        console.log(JSON.stringify({ event: event('pin_moved'), repo, tag, from: sha.slice(0, 12), to: commit.slice(0, 12) }));
      }
      return;
    }
    await githubRequest(
      `https://api.github.com/repos/${repo}/git/refs`,
      { method: 'POST', body: JSON.stringify({ ref: `refs/tags/${tag}`, sha: commit }) },
      token,
    );
  }

  async function dispatch(targetId: string): Promise<void> {
    const build = buildOf(lastJob(targetId));
    if (!build || build.state !== 'dispatching') return;
    const auth = await resolveAuthToken();
    const token = auth.accessToken;
    const repo = build.sourceRepo;
    try {
      const workflow = await githubRequest<{ state?: string }>(
        `https://api.github.com/repos/${repo}/actions/workflows/${spec.workflowFile}`,
        { allowStatuses: [404] },
        token,
      );
      if (workflow.status === 404) {
        save(targetId, {
          state: 'unavailable',
          detail: `${repo} has no ${label} release workflow. Sync the source with a GitHub login that has the "workflow" permission, then publish again.`,
        });
        return;
      }
      if (workflow.body?.state && workflow.body.state !== 'active') {
        save(targetId, { state: 'unavailable', detail: `The ${label} release workflow is ${workflow.body.state.replace(/_/g, ' ')} in ${repo}. Enable it in the Actions tab, then retry.` });
        return;
      }
      // Pin the run to the exact commit the local build used: a branch could have
      // moved on since, and the two halves of a release must be the same source.
      const pinRef = pinRefFor(spec, build.tag);
      await ensureSourceTag(token, repo, pinRef, build.commit, { repo: build.publishRepo, tag: build.tag });
      await spec.beforeDispatch?.(token, build, pinRef);
      const dispatchedAt = Date.now();
      // The single place Builder starts a GitHub Actions run, and only one of its
      // own release workflows (spec.workflowFile).
      await githubRequest(
        `https://api.github.com/repos/${repo}/actions/workflows/${spec.workflowFile}/dispatches`,
        { method: 'POST', body: JSON.stringify({ ref: pinRef, inputs: spec.dispatchInputs(build, pinRef) }) },
        token,
      );
      save(targetId, { state: 'queued', detail: `Waiting for GitHub Actions to start the ${label} build…`, dispatchedAt });
    } catch (error) {
      const message = errorText(error, token);
      const quota = QUOTA_PATTERN.test(message);
      // An older release.yml without Builder's input refuses it: the source sync
      // writes the current template.
      const outdated = /unexpected inputs?/i.test(message);
      save(targetId, {
        state: quota ? 'quota' : 'failed',
        detail: quota
          ? skippedForQuota
          : outdated
            ? `${spec.workflowFile} in ${repo} is older than this Builder. Sync the source to update it, then retry the ${label} build.`
            : `GitHub did not start the ${label} build: ${message}`,
      });
    }
  }

  // ── Follow the run ────────────────────────────────────────────

  async function findRun(token: string, build: CloudBuild): Promise<WorkflowRun | null> {
    const listed = await githubRequest<{ workflow_runs?: WorkflowRun[] }>(
      `https://api.github.com/repos/${build.sourceRepo}/actions/workflows/${spec.workflowFile}/runs?event=workflow_dispatch&per_page=20`,
      {},
      token,
    );
    const since = (build.dispatchedAt || 0) - 60_000;
    return (listed.body?.workflow_runs || [])
      .filter((run) => run.head_sha === build.commit && Date.parse(run.created_at) >= since)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0] || null;
  }

  /** GitHub records "the job was not started because…" as a check-run annotation. */
  async function runFailureReason(token: string, repo: string, runId: number): Promise<string | null> {
    const jobs = await githubRequest<{ jobs?: { id: number; conclusion: string | null }[] }>(
      `https://api.github.com/repos/${repo}/actions/runs/${runId}/jobs`,
      {},
      token,
    );
    for (const job of jobs.body?.jobs || []) {
      if (job.conclusion === 'success') continue;
      const annotations = await githubRequest<{ message?: string }[]>(
        `https://api.github.com/repos/${repo}/check-runs/${job.id}/annotations`,
        { allowStatuses: [403, 404] },
        token,
      ).catch(() => null);
      const message = (Array.isArray(annotations?.body) ? annotations!.body : []).map((entry) => entry.message || '').find(Boolean);
      if (message) return message;
    }
    return null;
  }

  async function follow(targetId: string): Promise<void> {
    const build = buildOf(lastJob(targetId));
    if (!build || !['queued', 'running'].includes(build.state)) return;
    const auth = await resolveAuthToken();
    const token = auth.accessToken;
    let run: WorkflowRun | null = null;
    if (build.runId) {
      run = (await githubRequest<WorkflowRun>(`https://api.github.com/repos/${build.sourceRepo}/actions/runs/${build.runId}`, {}, token)).body;
    } else {
      run = await findRun(token, build);
      if (!run) {
        if (Date.now() - (build.dispatchedAt || 0) > RUN_APPEAR_TIMEOUT_MS) {
          save(targetId, { state: 'failed', detail: `GitHub accepted the ${label} build but never started a run. Check the repository's Actions tab, then retry.` });
        }
        return;
      }
      save(targetId, { runId: run.id, runUrl: run.html_url });
    }
    if (run.status !== 'completed') {
      const running = run.status === 'in_progress';
      if (running && build.state !== 'running') save(targetId, { state: 'running', detail: spec.runningDetail });
      return;
    }
    if (run.conclusion === 'success') {
      save(targetId, { state: 'publishing', built: true, publishAttempts: 0, detail: `Adding the ${assetNoun} to the release…` });
      await publishAssets(targetId);
      return;
    }
    const reason = await runFailureReason(token, build.sourceRepo, run.id).catch(() => null);
    if (reason && QUOTA_PATTERN.test(reason)) {
      save(targetId, { state: 'quota', detail: skippedForQuota });
      return;
    }
    save(targetId, {
      state: 'failed',
      detail: `The ${label} build ${run.conclusion === 'cancelled' ? 'was cancelled' : 'failed'} on GitHub${reason ? `: ${redact(reason, [token]).slice(0, 240)}` : '. Open the run to see why.'}`,
    });
  }

  // ── Copy the built assets into the distribution release ──────

  /** The release an Actions-only build publishes into. It carries the source
   *  marker the retry path reads (lib/builder/core.ts parseReleaseSourceMetadata). */
  async function createDistributionRelease(token: string, build: CloudBuild): Promise<Release> {
    const created = await githubRequest<Release>(
      `https://api.github.com/repos/${build.publishRepo}/releases`,
      {
        method: 'POST',
        body: JSON.stringify({
          tag_name: build.tag,
          target_commitish: build.publishBranch || 'main',
          name: build.tag,
          body: `${label} release built on GitHub Actions by Cortex Builder.\n\n<!-- cortex-builder-source ${build.sourceRepo}@${build.commit} -->`,
          draft: false,
          prerelease: Boolean(build.prerelease),
        }),
      },
      token,
    );
    return { ...created.body, assets: created.body.assets || [] };
  }

  async function publishAssets(targetId: string): Promise<void> {
    const job = lastJob(targetId);
    const build = buildOf(job);
    if (!job || !build || build.state !== 'publishing') return;
    // The release the assets join is the one the local build publishes.
    if (job.state !== 'completed' && !build.createsRelease) {
      const waiting = job.state === 'running'
        ? `The ${assetNoun} is built; it joins the release as soon as the ${localLabel} build is published.`
        : `The ${assetNoun} is built; it joins the release once the ${localLabel} build is retried and published.`;
      if (build.detail !== waiting) save(targetId, { detail: waiting });
      return;
    }
    const auth = await resolveAuthToken();
    const token = auth.accessToken;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `cortex-builder-${spec.platform}-`));
    try {
      const pinRef = pinRefFor(spec, build.tag);
      const sourceTag = spec.sourceReleaseTag(build, pinRef);
      const source = await releaseByTag(token, build.sourceRepo, sourceTag);
      const built = (source?.assets || []).filter((asset) => spec.isAsset(asset.name));
      if (!built.some((asset) => spec.requiredAsset.test(asset.name))) {
        throw new Error(`the run finished but ${build.sourceRepo} has no ${label} app in release ${sourceTag}`);
      }
      const target = await releaseByTag(token, build.publishRepo, build.tag)
        || (build.createsRelease ? await createDistributionRelease(token, build) : null);
      if (!target) throw new Error(`release ${build.tag} is missing from ${build.publishRepo}`);
      // The token goes to curl in a private config file, never on its command line.
      const config = path.join(tmp, 'curl.cfg');
      fs.writeFileSync(config, `header = "Authorization: Bearer ${token}"\n`, { mode: 0o600 });
      // A transfer that stalls is cut off rather than left hanging; a download is
      // safe to repeat, an upload is retried by the next attempt below.
      const curl = (args: string[]) => runCommand('curl', [
        '--fail', '--silent', '--show-error', '--config', config,
        '--connect-timeout', '30', '--speed-limit', '1024', '--speed-time', '120',
        '-H', 'X-GitHub-Api-Version: 2022-11-28', ...args,
      ]);
      for (const asset of built) {
        const already = (target.assets || []).find((entry) => entry.name === asset.name);
        const uploaded = already && (already.state ?? 'uploaded') === 'uploaded';
        // The local build's own copy of a shared asset wins.
        if (uploaded && spec.onlyWhenMissing?.(asset.name)) continue;
        // The workflow mirrors to the distribution repository itself when the
        // DIST_REPO_TOKEN secret exists; that copy is already the right file.
        if (uploaded && already!.size === asset.size) continue;
        // A wrong size or an unfinished upload (an earlier attempt that dropped).
        if (already) await githubRequest(`https://api.github.com/repos/${build.publishRepo}/releases/assets/${already.id}`, { method: 'DELETE' }, token);
        const file = path.join(tmp, path.basename(asset.name));
        await curl(['--retry', '3', '--retry-all-errors', '--retry-delay', '5', '--location', '-H', 'Accept: application/octet-stream', '-o', file, `https://api.github.com/repos/${build.sourceRepo}/releases/assets/${asset.id}`]);
        await curl([
          '-X', 'POST',
          '-H', 'Accept: application/vnd.github+json',
          '-H', 'Content-Type: application/octet-stream',
          '--data-binary', `@${file}`,
          `https://uploads.github.com/repos/${build.publishRepo}/releases/${target.id}/assets?name=${encodeURIComponent(asset.name)}`,
        ]);
        fs.rmSync(file, { force: true });
      }
      const published = await releaseByTag(token, build.publishRepo, build.tag);
      const assets = (published?.assets || [])
        .filter((asset) => spec.isAsset(asset.name) && !spec.onlyWhenMissing?.(asset.name))
        .map((asset) => ({ name: asset.name, url: asset.browser_download_url, size: asset.size }));
      if (!assets.some((asset) => spec.requiredAsset.test(asset.name))) throw new Error(`the ${label} app did not appear in ${build.publishRepo} release ${build.tag}`);
      const isPrivate = (await githubRequest<{ private?: boolean }>(`https://api.github.com/repos/${build.publishRepo}`, {}, token)).body?.private !== false;
      const builderTarget = BUILDER_TARGETS.find((entry) => entry.id === targetId);
      save(targetId, {
        state: 'completed',
        detail: null,
        assets,
        command: isPrivate || !builderTarget ? null : spec.installCommand(build, builderTarget),
      });
    } catch (error) {
      const attempts = (build.publishAttempts || 0) + 1;
      const reason = errorText(error, token);
      // Keep `publishing`: the next poll copies again, skipping what already arrived.
      if (attempts < MAX_PUBLISH_ATTEMPTS) {
        save(targetId, { publishAttempts: attempts, detail: `Adding the ${assetNoun} was interrupted (${reason}); trying again (${attempts + 1} of ${MAX_PUBLISH_ATTEMPTS})…` });
      } else {
        save(targetId, { state: 'failed', publishAttempts: attempts, detail: `The ${label} build succeeded, but Builder could not add it to the release: ${reason}` });
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ── Poller ────────────────────────────────────────────────────

  function poller() {
    const pollers = (globalThis.__cortexBuilderCloudPollers ||= {});
    return (pollers[spec.platform] ||= { timer: null, busy: false });
  }

  /** One step for every in-flight build of this platform. Exported for the verifiers. */
  async function advance(): Promise<void> {
    for (const targetId of cloudTargetIds()) {
      const build = buildOf(lastJob(targetId));
      if (build?.cancelPending) {
        await finishPendingCancel(targetId).catch((error) => {
          console.warn(JSON.stringify({ scope, target: targetId, error: errorText(error) }));
        });
        continue;
      }
      if (!cloudBuildActive(build)) continue;
      try {
        if (build!.state === 'dispatching') await dispatch(targetId);
        else if (build!.state === 'publishing') await publishAssets(targetId);
        else await follow(targetId);
      } catch (error) {
        // A network blip or an expired login: keep the state, try again next tick.
        console.warn(JSON.stringify({ scope, target: targetId, error: errorText(error) }));
      }
    }
  }

  async function tick(): Promise<void> {
    const state = poller();
    state.timer = null;
    if (state.busy) return;
    state.busy = true;
    try {
      await advance();
    } finally {
      state.busy = false;
      ensurePolling();
    }
  }

  /** Starts (or keeps) the poller while any target has a build of this platform in flight. */
  function ensurePolling(immediate = false): void {
    const state = poller();
    const active = cloudTargetIds().some((targetId) => {
      const build = buildOf(lastJob(targetId));
      return cloudBuildActive(build) || Boolean(build?.cancelPending);
    });
    if (!active) return;
    if (immediate && state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    if (state.timer || state.busy) return;
    state.timer = setTimeout(() => { void tick(); }, immediate ? 0 : POLL_MS);
    state.timer.unref?.();
  }

  // ── Cancel ────────────────────────────────────────────────────

  /** Stops the cloud build: cancels its GitHub Actions run so it stops using
   *  minutes. Only before the run finished; copying a finished build is short
   *  and leaves the release half-updated if interrupted. */
  async function cancel(target: BuilderTarget): Promise<CloudBuild> {
    const build = buildOf(lastJob(target.id));
    if (!build || !cloudBuildActive(build)) throw new Error(`There is no ${label} build running`);
    if (build.state === 'publishing') throw new Error(`The ${label} build already finished; its ${assetNoun} is being added to the release`);
    const token = (await resolveAuthToken()).accessToken;
    let runId = build.runId;
    if (!runId) {
      const run = build.dispatchedAt ? await findRun(token, build) : null;
      if (!run) throw new Error(`GitHub has not started the ${label} run yet. Try again in a few seconds.`);
      runId = run.id;
      save(target.id, { runId: run.id, runUrl: run.html_url });
    }
    const response = await githubRequest(
      `https://api.github.com/repos/${build.sourceRepo}/actions/runs/${runId}/cancel`,
      { method: 'POST', allowStatuses: [409] },
      token,
    );
    // 409: the run already completed; the next poll reports how it ended.
    if (response.status === 409) throw new Error(`The ${label} run already finished on GitHub`);
    console.info(JSON.stringify({ event: event('canceled'), target: target.id, runId }));
    return save(target.id, { state: 'canceled', detail: `You cancelled the ${label} build. The ${localLabel} release is not affected.` })!;
  }

  /** Cancels the GitHub run of a stopped build; false while GitHub has not
   *  created it yet. A run that already completed needs nothing. */
  async function cancelRun(targetId: string): Promise<boolean> {
    const build = buildOf(lastJob(targetId));
    if (!build) return true;
    const token = (await resolveAuthToken()).accessToken;
    let runId = build.runId;
    if (!runId) {
      if (!build.dispatchedAt) return false;
      const run = await findRun(token, build);
      if (!run) return false;
      runId = run.id;
      save(targetId, { runId: run.id, runUrl: run.html_url });
    }
    await githubRequest(
      `https://api.github.com/repos/${build.sourceRepo}/actions/runs/${runId}/cancel`,
      { method: 'POST', allowStatuses: [409] },
      token,
    );
    console.info(JSON.stringify({ event: event('canceled'), target: targetId, runId, with: 'release-stop' }));
    return true;
  }

  /** The release studio's Stop: the cloud half stops with the local build. */
  async function stopWithRelease(targetId: string): Promise<void> {
    const build = buildOf(lastJob(targetId));
    if (!build || !cloudBuildActive(build)) return;
    if (build.state === 'publishing') {
      // The run already finished; it was only waiting for the release to copy into.
      save(targetId, { state: 'canceled', detail: 'Stopped with the release.' });
      return;
    }
    save(targetId, { state: 'canceled', detail: 'Stopped with the release.', cancelPending: true });
    try {
      if (await cancelRun(targetId)) save(targetId, { state: 'canceled', cancelPending: false });
    } catch (error) {
      console.warn(JSON.stringify({ scope, target: targetId, error: errorText(error) }));
    }
    ensurePolling(true);
  }

  /** Finishes a cancel requested before GitHub created the run. */
  async function finishPendingCancel(targetId: string): Promise<void> {
    const build = buildOf(lastJob(targetId));
    if (!build?.cancelPending) return;
    const done = await cancelRun(targetId);
    const gaveUp = !done && (!build.dispatchedAt || Date.now() - build.dispatchedAt > RUN_APPEAR_TIMEOUT_MS);
    if (done || gaveUp) save(targetId, { state: 'canceled', cancelPending: false });
  }

  /** "Retry" from the result view, once the local release is published. */
  function start(target: BuilderTarget): CloudBuild | null {
    const job = targetRecord(target.id).lastJob;
    if (!job || job.state !== 'completed' || !targetBuildsInCloud(target)) return null;
    const previous = buildOf(job);
    if (cloudBuildActive(previous)) throw new Error(`The ${label} build is already running`);
    // The run already succeeded and only the copy failed: copy again, which
    // spends no GitHub Actions minutes.
    if (previous?.built && previous.state === 'failed') {
      save(target.id, { state: 'publishing', publishAttempts: 0, detail: `Adding the ${assetNoun} to the release…` });
      ensurePolling(true);
      return buildOf(job);
    }
    job[spec.platform] = initial(job, job.result as { repo?: unknown } | null);
    job[spec.optionKey] = true;
    save(target.id, {});
    ensurePolling(true);
    return job[spec.platform] ?? null;
  }

  return { initial, reusable, workflowState, advance, ensurePolling, cancel, stopWithRelease, start };
}

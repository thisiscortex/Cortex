// The macOS half of a release made on a Windows PC, built on GitHub Actions.
//
// A Windows PC cannot build the macOS app. When the user opts in ("Also build
// macOS on GitHub Actions", off by default because it uses their Actions
// minutes — macOS runners cost the most), Builder dispatches the release.yml
// workflow that the source sync put in the user's source repository as soon as
// the confirmed Windows build starts, so both build in parallel, and copies the
// macOS apps into the same distribution release once the Windows release is
// published. The mirror image of lib/builder/windows-cloud.ts; the engine is
// lib/builder/cloud-build.ts.
//
// The run is dispatched on a Builder-owned pin tag (`builder-macos/<tag>`) with
// `builder_source_release` set to that pin: release.yml then publishes its
// assets to a release of the pin in the source repository (never the release
// tag itself, which a Windows Actions build may already have published) and
// leaves the distribution repository to Builder.

import {
  cloudBuildActive,
  createCloudBuildEngine,
  pinRefFor,
  releaseByTag,
  targetBuildsInCloud,
  type CloudBuild,
} from './cloud-build';
import { githubRequest } from './http';
import { installCommands } from './core';
import type { BuilderTarget } from './target-types';

export type MacosBuild = CloudBuild;

export const MACOS_WORKFLOW_FILE = 'release.yml';
/** The workflow_dispatch input of installer/ci/release.yml that marks a Builder run. */
export const MACOS_BUILDER_INPUT = 'builder_source_release';
const PIN_PREFIX = 'builder-macos';
/** The two macOS app zips (never the Windows `-win-x64.zip`) and the script install. */
const MACOS_APP_ZIP = /^(?!.*-win-).+-(arm64|x64)\.zip$/i;
const SUPPORT_BUNDLE = 'support.tar.gz';

/** Not a release.yml tag trigger (`cortex-v*` / `w3i-v*`), so creating it
 *  never starts a second, push-triggered run. */
export function macosPinRef(tag: string): string {
  return pinRefFor({ pinPrefix: PIN_PREFIX }, tag);
}

const isMacosAsset = (name: string) => MACOS_APP_ZIP.test(name) || name === 'install.sh' || name === SUPPORT_BUNDLE;

const engine = createCloudBuildEngine({
  platform: 'macos',
  optionKey: 'buildMacos',
  label: 'macOS',
  localLabel: 'Windows',
  assetNoun: 'macOS apps',
  workflowFile: MACOS_WORKFLOW_FILE,
  pinPrefix: PIN_PREFIX,
  runningDetail: 'Building the macOS apps on GitHub Actions (about 30–45 minutes)…',
  dispatchInputs: (build, pinRef) => ({ tag: build.tag, [MACOS_BUILDER_INPUT]: pinRef }),
  sourceReleaseTag: (_build, pinRef) => pinRef,
  isAsset: isMacosAsset,
  requiredAsset: MACOS_APP_ZIP,
  // The support bundle is platform-independent: the Windows release already has one.
  onlyWhenMissing: (name) => name === SUPPORT_BUNDLE,
  installCommand: (build, target) => installCommands({ repo: build.publishRepo, tag: build.tag, private: false }, {
    tagPrefix: target.release.tagPrefix,
    publicRepoEnv: target.release.install.publicRepoEnv,
    sourceRepoEnv: target.release.install.sourceRepoEnv,
    versionEnv: target.release.install.versionEnv,
    assetName: target.release.install.assetName,
  }).pinned,
  // The pin's source release belongs to Builder. One left by an earlier attempt
  // (possibly of another commit) is removed, so the copy can only read this run.
  beforeDispatch: async (token, build, pinRef) => {
    const stale = await releaseByTag(token, build.sourceRepo, pinRef);
    if (!stale) return;
    await githubRequest(`https://api.github.com/repos/${build.sourceRepo}/releases/${stale.id}`, { method: 'DELETE', allowStatuses: [404] }, token);
    console.log(JSON.stringify({ event: 'builder.macos.stale_source_release_removed', repo: build.sourceRepo, tag: pinRef }));
  },
});

/** For the safety check: does release.yml at the release commit take Builder's
 *  input? An older template refuses the dispatch ("Unexpected inputs"). */
export async function macosWorkflowAcceptsBuilder(token: string | null | undefined, repo: string, commit: string): Promise<{ ok: boolean; detail: string }> {
  const file = await githubRequest<{ content?: string; encoding?: string }>(
    `https://api.github.com/repos/${repo}/contents/.github/workflows/${MACOS_WORKFLOW_FILE}?ref=${encodeURIComponent(commit)}`,
    { allowStatuses: [404] },
    token,
  );
  const text = file.status === 200 && file.body?.encoding === 'base64' ? Buffer.from(file.body.content || '', 'base64').toString('utf8') : '';
  return text.includes(`${MACOS_BUILDER_INPUT}:`)
    ? { ok: true, detail: `${MACOS_WORKFLOW_FILE} at ${commit.slice(0, 7)} supports Builder releases` }
    : { ok: false, detail: `${MACOS_WORKFLOW_FILE} at ${commit.slice(0, 7)} is older than this Builder: sync the source to update it` };
}

export const macosBuildActive = cloudBuildActive;
export const targetBuildsMacosInCloud = targetBuildsInCloud;
export const initialMacosBuild = engine.initial;
/** A retry of the same tag and commit keeps a macOS build that is still good. */
export const reusableMacosBuild = engine.reusable;
/** For the safety check: can this source repository run the macOS build? */
export const macosWorkflowState = engine.workflowState;
/** One step for every in-flight macOS build. Exported for the verifier. */
export const advanceMacosBuilds = engine.advance;
export const ensureMacosPolling = engine.ensurePolling;
export const cancelMacosBuild = engine.cancel;
/** The release studio's Stop: the macOS half stops with the Windows build. */
export const stopMacosWithRelease = engine.stopWithRelease;
/** "Retry macOS build" once the Windows release is published. */
export const startMacosBuild = (target: BuilderTarget): MacosBuild | null => engine.start(target);

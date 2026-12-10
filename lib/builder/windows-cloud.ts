// The Windows half of a Builder release, built on GitHub Actions.
//
// A Windows app cannot be built on the Mac that runs the local release. When
// the user opts in ("Build Windows on GitHub Actions", off by default because
// it uses their Actions minutes), Builder dispatches the release-windows.yml
// workflow that the source sync put in the user's source repository as soon as
// the confirmed macOS build starts, and copies the Windows assets into the same
// distribution release once macOS is published. A Windows PC that chooses
// Actions instead of a local build runs only this half, which then creates the
// release itself (`createsRelease`).
//
// The engine (dispatch, follow, copy, cancel, poller) is lib/builder/cloud-build.ts.

import {
  cloudBuildActive,
  createCloudBuildEngine,
  pinRefFor,
  targetBuildsInCloud,
  type CloudBuild,
  type CloudBuildAsset,
  type CloudBuildState,
} from './cloud-build';
import type { BuilderTarget } from './target-types';

export type WindowsBuildState = CloudBuildState;
export type WindowsBuildAsset = CloudBuildAsset;
export type WindowsBuild = CloudBuild;

export const WINDOWS_WORKFLOW_FILE = 'release-windows.yml';
const PIN_PREFIX = 'builder-windows';
/** Assets the Windows workflow publishes that the installer needs: the app, the
 *  double-clickable installer and the script install. support.tar.gz is
 *  platform-independent and already in the macOS release. */
const WINDOWS_ASSET_PATTERNS = [/-win-x64\.zip$/i, /^(Cortex|W3I)-Installer\.exe$/i, /^install\.ps1$/i];

/** The run is pinned with a Builder-owned tag in the source repository. It must
 *  not be the release tag itself: release.yml runs on every pushed `cortex-v*`
 *  / `w3i-v*` tag, so creating that tag would start a second, macOS cloud build. */
export function windowsPinRef(tag: string): string {
  return pinRefFor({ pinPrefix: PIN_PREFIX }, tag);
}

export function windowsInstallCommand(repo: string, tag: string): string {
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  return `$env:CORTEX_PUBLIC_REPO=${quote(repo)}; $env:CORTEX_VERSION=${quote(tag)}; irm ${quote(`https://github.com/${repo}/releases/download/${tag}/install.ps1`)} | iex`;
}

const engine = createCloudBuildEngine({
  platform: 'windows',
  optionKey: 'buildWindows',
  label: 'Windows',
  localLabel: 'macOS',
  assetNoun: 'Windows installer',
  workflowFile: WINDOWS_WORKFLOW_FILE,
  pinPrefix: PIN_PREFIX,
  runningDetail: 'Building the Windows app on GitHub Actions (about 20–30 minutes)…',
  dispatchInputs: (build) => ({ tag: build.tag }),
  // release-windows.yml attaches its assets to the source release of the tag.
  sourceReleaseTag: (build) => build.tag,
  isAsset: (name) => WINDOWS_ASSET_PATTERNS.some((pattern) => pattern.test(name)),
  requiredAsset: /\.zip$/i,
  installCommand: (build) => windowsInstallCommand(build.publishRepo, build.tag),
});

export const windowsBuildActive = cloudBuildActive;
export const targetBuildsWindowsInCloud = targetBuildsInCloud;
export const initialWindowsBuild = engine.initial;
/** A retry of the same tag and commit keeps a Windows build that is still good. */
export const reusableWindowsBuild = engine.reusable;
/** For the safety check: can this source repository run the Windows build? */
export const windowsWorkflowState = engine.workflowState;
/** One step for every in-flight Windows build. Exported for the verifier. */
export const advanceWindowsBuilds = engine.advance;
export const ensureWindowsPolling = engine.ensurePolling;
export const cancelWindowsBuild = engine.cancel;
/** The release studio's Stop: the Windows half stops with the macOS build. */
export const stopWindowsWithRelease = engine.stopWithRelease;
/** "Retry Windows build" once the macOS release is published. */
export const startWindowsBuild = (target: BuilderTarget): WindowsBuild | null => engine.start(target);

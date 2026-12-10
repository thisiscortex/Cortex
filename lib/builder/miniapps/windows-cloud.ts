// The Windows installer (.exe) of a mini app release, built on GitHub Actions.
// A Mac cannot build the NSIS installer, so Builder dispatches the
// Windows workflow the packaging kit put in the mini app's repository, the
// same way lib/builder/windows-cloud.ts does for Cortex, on the shared engine in
// lib/builder/cloud-build.ts. The run publishes to a release of Builder's pin
// tag; its installer is copied into the real release once the macOS DMG is
// published, so the two never race to create the release.

import {
  cloudBuildActive,
  createCloudBuildEngine,
  pinRefFor,
  releaseByTag,
  type CloudBuild,
} from '../cloud-build';
import { githubRequest } from '../http';
import type { BuilderTarget } from '../target-types';
import { MINI_APP_KIT_WORKFLOW } from './kit';

export const MINI_APP_WINDOWS_WORKFLOW = MINI_APP_KIT_WORKFLOW;
/** The workflow_dispatch input that marks a Builder run (see the kit's workflow). */
export const MINI_APP_WINDOWS_INPUT = 'builder_source_release';
const PIN_PREFIX = 'builder-miniapp-windows';
const WINDOWS_INSTALLER = /-win-x64\.exe$/i;

export type MiniAppWindowsBuild = CloudBuild;

export function miniAppWindowsPinRef(tag: string): string {
  return pinRefFor({ pinPrefix: PIN_PREFIX }, tag);
}

export function miniAppWindowsInstallCommand(repo: string, tag: string): string {
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  return `$env:MINIAPP_PUBLIC_REPO=${quote(repo)}; $env:MINIAPP_VERSION=${quote(tag)}; irm ${quote(`https://github.com/${repo}/releases/download/${tag}/install.ps1`)} | iex`;
}

const engine = createCloudBuildEngine({
  platform: 'miniappWindows',
  optionKey: 'buildMiniappWindows',
  label: 'Windows',
  localLabel: 'macOS',
  assetNoun: 'Windows installer',
  workflowFile: MINI_APP_WINDOWS_WORKFLOW,
  pinPrefix: PIN_PREFIX,
  runningDetail: 'Building the Windows installer on GitHub Actions (about 10–15 minutes)…',
  dispatchInputs: (build, pinRef) => ({ tag: build.tag, [MINI_APP_WINDOWS_INPUT]: pinRef }),
  sourceReleaseTag: (_build, pinRef) => pinRef,
  isAsset: (name) => WINDOWS_INSTALLER.test(name),
  requiredAsset: WINDOWS_INSTALLER,
  installCommand: (build) => miniAppWindowsInstallCommand(build.publishRepo, build.tag),
  // The pin's release belongs to Builder: one left by an earlier attempt is removed.
  beforeDispatch: async (token, build, pinRef) => {
    const stale = await releaseByTag(token, build.sourceRepo, pinRef);
    if (!stale) return;
    await githubRequest(`https://api.github.com/repos/${build.sourceRepo}/releases/${stale.id}`, { method: 'DELETE', allowStatuses: [404] }, token);
  },
});

export const miniAppWindowsActive = cloudBuildActive;
export const initialMiniAppWindows = engine.initial;
export const advanceMiniAppWindows = engine.advance;
export const ensureMiniAppWindowsPolling = engine.ensurePolling;
export const miniAppWindowsWorkflowState = engine.workflowState;
export const cancelMiniAppWindows = (target: BuilderTarget): Promise<CloudBuild> => engine.cancel(target);
export const stopMiniAppWindowsWithRelease = engine.stopWithRelease;
/** "Retry Windows installer" once the macOS release is published. */
export const startMiniAppWindows = (target: BuilderTarget): CloudBuild | null => engine.start(target);

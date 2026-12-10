// Releasing Cortex from a Windows host.
//
// A Windows PC builds only the Windows release; macOS is not built there. By
// default it builds locally with Cortex's own bundled release-windows-local.ps1
// (never the build workspace's copy: that script receives the GitHub token and
// decides where the release is published) pointed at the build workspace, which
// already speaks Builder's CORTEX_BUILDER_PHASE / CORTEX_BUILDER_RESULT protocol.
// When the user opts in to GitHub Actions instead, nothing is built locally:
// lib/builder/windows-cloud.ts dispatches the workflow, creates the release in
// the distribution repository and copies the Windows assets into it.

import fs from 'fs';
import { bundledReleaseFile, commandExists, releaseChildEnv } from './process';
import type { BuilderTarget } from './target-types';

export const WINDOWS_RELEASE_SCRIPT = 'release-windows-local.ps1';
/** build-installer.ps1 in a source that can embed a user's distribution repository. */
const INSTALLER_REPO_OVERRIDE = 'CORTEX_INSTALLER_DISTRIBUTION_REPO';

export function isWindowsHost(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32';
}

export interface WindowsLocalRun {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

export interface WindowsLocalInput {
  target: BuilderTarget;
  workspace: string;
  tag: string;
  sourceRepo: string;
  publishRepo: string;
  publishTarget: string;
  token: string;
}

/** The PowerShell invocation of the bundled Windows release script. */
export function windowsLocalRun(input: WindowsLocalInput): WindowsLocalRun {
  const script = bundledReleaseFile(WINDOWS_RELEASE_SCRIPT);
  return {
    command: 'powershell.exe',
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, input.tag, '-TargetArch', 'x64'],
    env: {
      ...releaseChildEnv(),
      CORTEX_BUILDER_RELEASE: '1',
      CORTEX_SOURCE_DIR: input.workspace,
      SOURCE_REPO: input.sourceRepo,
      PUBLISH_REPO: input.publishRepo,
      PUBLISH_TARGET: input.publishTarget,
      // The script keeps the token only in its own memory and clears it from the
      // environment before the workspace's build commands run.
      GITHUB_TOKEN: input.token,
      CORTEX_RELEASE_REQUIRE: 'windows',
      CORTEX_RELEASE_PRERELEASE: input.target.release.prerelease ? '1' : '0',
      // Cortex's own install script ships in the release and inside the .exe.
      CORTEX_INSTALL_SCRIPT: bundledReleaseFile('install.ps1'),
      BUILD_EXE: '1',
      [INSTALLER_REPO_OVERRIDE]: input.publishRepo,
    },
  };
}

/** Whether the workspace's build-installer.ps1 can point the .exe at the user's repository. */
export function installerSupportsRepoOverride(workspace: string): boolean {
  try {
    return fs.readFileSync(`${workspace}/build-installer.ps1`, 'utf8').includes(INSTALLER_REPO_OVERRIDE);
  } catch {
    return false;
  }
}

export interface HostCheck {
  name: string;
  ok: boolean;
  detail: string;
  advisory?: boolean;
}

/** Safety-check rows for a local Windows build. */
export function windowsLocalChecks(workspace: string): HostCheck[] {
  return [
    { name: 'Windows PowerShell', ok: commandExists('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major']), detail: 'powershell.exe' },
    { name: '.NET 8 SDK', ok: commandExists('dotnet', ['--list-sdks']), detail: 'builds the Windows installer (.exe)' },
    installerSupportsRepoOverride(workspace)
      ? { name: 'Installer for your distribution repository', ok: true, detail: 'build-installer.ps1' }
      : { name: 'Installer for your distribution repository', ok: false, detail: 'build-installer.ps1 in this source cannot target your own repository yet: update the source from Cortex, then sync' },
  ];
}

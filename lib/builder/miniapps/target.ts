// The Builder target of one mini app release. The compiled-in BuilderTargets
// (Cortex, CallBot) describe a repository the user cloned; a mini app has no
// such repository until Builder stages one, so its target is built here from a
// fixed recipe. The project supplies only its name and release identity (both
// validated by kit.ts): never a command, an artifact path or a destination. The
// result runs on the same release plan, build/publish driver and artifact
// validation as every other target.

import crypto from 'node:crypto';
import path from 'node:path';
import { BUILDER_DIR } from '../../paths';
import type { BuilderTarget, MacArch } from '../target-types';
import { TAURI_RECIPE } from '../../installed-apps/local-runtime/tauri';
import { MINI_APP_OUTPUT_DIRS, type MiniAppRuntime } from './kit';
import { MINI_APP_TARGET_PREFIX } from './target-id';
import { managedWindowsRust } from '../../installed-apps/local-runtime/windows-rust';

export const MINI_APP_TAG_PREFIX = 'v';
export const MINI_APP_RELEASE_STAMP = 'miniapp-release.json';

export interface MiniAppTargetInput {
  targetId: string;
  slug: string;
  displayName: string;
  /** Release version without the tag prefix; a placeholder before a release is planned. */
  version: string;
  /** Which Mac architectures the release builds (default: both, as Cortex does). */
  macArch?: MacArch;
  /** What the project is built with (default Electron). */
  runtime?: MiniAppRuntime;
  /** Host-owned selection; never accepted from the renderer or project. */
  hostPlatform?: NodeJS.Platform;
}

const ARCHES_OF = { both: ['arm64', 'x64'], arm64: ['arm64'], x64: ['x64'] } as const;

/** The architectures a release of this choice builds. */
export const macArches = (choice: MacArch = 'both') => ARCHES_OF[choice];

/** `miniapp-<slug>-<hash>`: stable for a source key, unique across sources. */
export function miniAppTargetId(sourceKey: string, slug: string): string {
  const hash = crypto.createHash('sha1').update(sourceKey).digest('hex').slice(0, 6);
  const clean = slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'app';
  return `${MINI_APP_TARGET_PREFIX}${clean}-${hash}`;
}

export function miniAppWorkspaceDir(targetId: string): string {
  return path.join(BUILDER_DIR, 'miniapp-workspaces', targetId);
}

/** The macOS installer a release of this version builds on this Mac. */
export function miniAppDmgName(slug: string, version: string, arch: string = process.arch): string {
  return `${slug}-${version}-mac-${arch}.dmg`;
}

export function miniAppExeName(slug: string, version: string): string {
  return `${slug}-${version}-win-x64.exe`;
}

export function buildMiniAppTarget(input: MiniAppTargetInput): BuilderTarget {
  const windows = (input.hostPlatform ?? process.platform) === 'win32';
  const arches = macArches(input.macArch);
  const runtime = input.runtime ?? 'electron';
  const outputDir = MINI_APP_OUTPUT_DIRS[runtime];
  const tauri = runtime === 'tauri';
  const installers = windows ? [miniAppExeName(input.slug, input.version)] : arches.map((arch) => miniAppDmgName(input.slug, input.version, arch));
  return {
    id: input.targetId,
    productId: 'miniapp',
    displayName: input.displayName,
    source: {
      repositoryUrl: '',
      ref: '',
      credentialAppId: 'miniapp',
      officialRepo: '',
      officialBranch: 'main',
    },
    workspace: { root: path.join(BUILDER_DIR, 'miniapp-workspaces'), directoryName: input.targetId },
    release: {
      tagPrefix: MINI_APP_TAG_PREFIX,
      distRepoName: input.slug,
      sourceRepoName: input.slug,
      prerelease: false,
      install: { publicRepoEnv: 'MINIAPP_PUBLIC_REPO', sourceRepoEnv: 'MINIAPP_SOURCE_REPO', versionEnv: 'MINIAPP_VERSION', assetName: windows ? 'install.ps1' : 'install.sh' },
    },
    identity: null,
    allowSharedIdentity: true,
    preflight: {
      requiredFiles: tauri
        ? ['package.json', 'bun.lock', 'scripts/cortex-tauri-dist.cjs', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml']
        : ['package.json', 'bun.lock', 'electron-builder.cortex.cjs', 'electron/main.cjs'],
      requiredCommands: [
        { label: 'bun', command: 'bun', args: ['--version'], severity: 'required' },
        { label: 'jq', command: 'jq', args: ['--version'], severity: 'required' },
        ...(windows ? [{ label: 'Node.js', command: 'node', args: ['--version'], severity: 'required' as const }] : []),
        ...(tauri ? [windows && managedWindowsRust()
          ? { label: `Rust ${TAURI_RECIPE.rustToolchain}`, command: managedWindowsRust()!.rustc, args: ['--version'], severity: 'required' as const }
          : { label: `Rust ${TAURI_RECIPE.rustToolchain}`, command: 'rustup', args: ['run', TAURI_RECIPE.rustToolchain, 'rustc', '--version'], severity: 'required' as const }] : []),
      ],
      minFreeKb: 2 * 1024 * 1024,
      capabilities: [],
      hostPlatforms: windows ? ['win32'] : ['darwin'],
    },
    dev: null,
    build: {
      steps: [
        { phase: 'Installing dependencies', command: 'bun', args: tauri ? ['install', '--frozen-lockfile', '--ignore-scripts'] : ['install', '--frozen-lockfile'] },
        {
          phase: windows ? 'Building the Windows installer' : 'Building the macOS installer',
          command: 'bun',
          args: windows ? ['run', 'dist:win'] : ['run', 'dist:mac', ...arches.map((arch) => `--${arch}`)],
          env: { MINIAPP_VERSION: input.version, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
          // Developer ID signing and notarization: the kit's config reads MINIAPP_SIGNED.
          ...(!windows ? { signedEnv: { MINIAPP_SIGNED: '1', CSC_IDENTITY_AUTO_DISCOVERY: 'true' } } : {}),
        },
      ],
    },
    versionStamp: { file: MINI_APP_RELEASE_STAMP, fields: ['tag', 'commit', 'builtAt', 'publishRepo'] },
    artifacts: installers.map((name) => ({ kind: 'file' as const, name, path: `${outputDir}/${name}`, required: true })),
    // Cortex's own installers, uploaded beside the DMG: they never come from the project.
    bundledAssets: [
      { bundledName: path.join('installer', 'miniapp-kit', 'install.sh'), uploadName: 'install.sh' },
      { bundledName: path.join('installer', 'miniapp-kit', 'install.ps1'), uploadName: 'install.ps1' },
    ],
    cleanupPaths: [outputDir, 'node_modules', ...(tauri ? ['src-tauri/target'] : []), MINI_APP_RELEASE_STAMP],
  };
}

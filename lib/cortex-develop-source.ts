import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { CORTEX_BUILDER_PRODUCT_ID } from './appstore';
import { requestGitHubSourceCredential } from './appstore-subscription';
import type { BuilderTarget, IdentityEditValue } from './builder/target-types';
import { removeInstallTree } from './appstore/engine/removal';
import { ACTIVE_PRODUCT_ID } from './product/profile';
import { CORTEX_DEVELOP_ROOT, CORTEX_DEVELOP_WORKSPACE, CORTEX_DEVELOP_WORKSPACE_SPEC, cortexDevelopWorkspaceIfReady, isCheckout } from './cortex-develop-workspace';
import { UPSTREAM_STATE_FILE, officialCloneUrl, officialRepository, resolveSourceMode, workspaceSourceMode, writeInitialUpstreamState, type SourceMode } from './builder/source-mode';

// The Cortex source checkout that Cortex Builder's Develop tab opens by default.
// Unlike the managed Builder build workspace, this is the user's own working
// copy: it lives outside Cortex's state directory so an App Store uninstall
// never deletes their work. The install pulls the source once and then resets
// its history, because the next Builder step connects the checkout to the
// user's own GitHub repository. Later destructive replacement happens only
// through Builder's separately confirmed source-clean workflow.
export const CORTEX_DEVELOP_REPOSITORY_URL =
  'https://github.com/thisiscortex/Cortex-AI.git';
// Empty means "whatever the repository's default branch is", which is what a
// working copy wants. Set CORTEX_DEVELOP_REF to pin a branch instead.
export const CORTEX_DEVELOP_REPOSITORY_REF = process.env.CORTEX_DEVELOP_REF?.trim() || '';

// thisiscortex mints an expiring, repository-scoped read token per app id. The
// Builder id is the default; point this at a dedicated id if the service scopes
// the Builder credential to cortex-builder-app only.
export const CORTEX_DEVELOP_SOURCE_APP_ID =
  process.env.CORTEX_DEVELOP_SOURCE_APP_ID?.trim() || CORTEX_BUILDER_PRODUCT_ID;

export { CORTEX_DEVELOP_ROOT, CORTEX_DEVELOP_WORKSPACE, cortexDevelopWorkspaceIfReady };

// A release built from Builder's working checkout must be a different macOS
// application identity from the official Cortex bundle. Apply this only to a
// newly cloned user checkout; later syncs must preserve whatever identity the
// user has chosen while developing their fork.
export const CORTEX_DEVELOP_BUNDLE_ID = 'com.local.cortex.development';
export const CORTEX_DEVELOP_PRODUCT_NAME = 'Cortex Development';

// ── Product flavour ─────────────────────────────────────────────────────
//
// The same add-on ships inside Cortex and inside W3I (the `w3i-main` branch).
// Inside W3I it must pull and develop the W3I source — branch `w3i-main` —
// and release it to repositories of its own, never Cortex's. Everything W3I
// does differently is the single block below; the Cortex values are the
// literals this file has always had, so a Cortex build is unchanged.

const IS_W3I = ACTIVE_PRODUCT_ID === 'w3i';
export const W3I_DEVELOP_BUNDLE_ID = 'com.local.w3i.development';
export const W3I_DEVELOP_PRODUCT_NAME = 'W3I Development';
const W3I_RELEASE_BUNDLE_ID = 'com.appfactory123.w3i';

// ── Builder target manifest ─────────────────────────────────────────────
//
// The functions below this point are generic: they take a BuilderTarget and
// operate on whichever workspace/identity/credential it declares. Cortex's own
// target is defined here (not in lib/builder/targets.ts) so its literals —
// the upstream URL, workspace path, and bundle identity above — stay in one
// place. Every function Builder shipped before multi-target support keeps its
// old name and signature as a thin wrapper around the generic one bound to
// CORTEX_BUILDER_TARGET, so existing callers are unaffected by this refactor.

export const CORTEX_BUILDER_TARGET: BuilderTarget = {
  id: 'cortex',
  productId: CORTEX_BUILDER_PRODUCT_ID,
  displayName: IS_W3I ? 'W3I' : 'Cortex',
  source: {
    repositoryUrl: CORTEX_DEVELOP_REPOSITORY_URL,
    // W3I is developed on its own long-lived branch of the same repository.
    ref: IS_W3I ? (process.env.W3I_DEVELOP_REF?.trim() || 'w3i-main') : CORTEX_DEVELOP_REPOSITORY_REF,
    refEnvVar: IS_W3I ? 'W3I_DEVELOP_REF' : 'CORTEX_DEVELOP_REF',
    credentialAppId: CORTEX_DEVELOP_SOURCE_APP_ID,
    credentialAppIdEnvVar: 'CORTEX_DEVELOP_SOURCE_APP_ID',
    officialRepo: 'thisiscortex/Cortex-AI',
    officialBranch: IS_W3I ? 'w3i-main' : 'main',
    // W3I lives on a non-default branch of the same repository, so a fork's
    // default branch would carry Cortex, not W3I: it stays on the private flow.
    forkWhenPublic: !IS_W3I,
    officialRepoEnvVar: 'CORTEX_DEVELOP_OFFICIAL_REPO',
  },
  workspace: CORTEX_DEVELOP_WORKSPACE_SPEC,
  release: {
    tagPrefix: IS_W3I ? 'w3i-v' : 'cortex-v',
    distRepoName: IS_W3I ? 'w3i-ai-sessions-dist' : 'cortex-ai-sessions-dist',
    distRepoNameEnvVar: IS_W3I ? 'W3I_BUILDER_DISTRIBUTION_REPO' : 'CORTEX_BUILDER_DISTRIBUTION_REPO',
    sourceRepoName: IS_W3I ? 'Web3Intelligence-AI' : 'Cortex-AI',
    // Stable: the user's distribution repository holds only their own builds,
    // so its newest release is what the DMG/EXE installers and the app's
    // updater install ("Latest"), while install commands pin the exact tag.
    prerelease: false,
    install: {
      publicRepoEnv: 'CORTEX_PUBLIC_REPO',
      sourceRepoEnv: 'CORTEX_SOURCE_REPO',
      versionEnv: 'CORTEX_VERSION',
      assetName: 'install.sh',
    },
  },
  identity: IS_W3I
    ? {
      // W3I's identity lives in its product profile, not in package.json, so a
      // development W3I is a profile whose bundle id, name, user-data, state
      // directory and browser partition all differ from the released W3I.
      bundleId: W3I_DEVELOP_BUNDLE_ID,
      productName: W3I_DEVELOP_PRODUCT_NAME,
      edits: [
        { file: 'products/w3i/profile.json', kind: 'json-set', pointer: '/appId', value: '@bundleId' },
        { file: 'products/w3i/profile.json', kind: 'json-set', pointer: '/productName', value: '@productName' },
        { file: 'products/w3i/profile.json', kind: 'json-set', pointer: '/marketingName', value: { literal: 'Web3Intelligence Development' } },
        { file: 'products/w3i/profile.json', kind: 'json-set', pointer: '/electronUserDataName', value: '@productName' },
        { file: 'products/w3i/profile.json', kind: 'json-set', pointer: '/stateDirectoryName', value: { literal: '.cortex-ai-sessions-w3i-development' } },
        { file: 'products/w3i/profile.json', kind: 'json-set', pointer: '/browserPartition', value: { literal: 'persist:w3i-development-internal-browser-native' } },
        { file: 'products/w3i/profile.json', kind: 'json-set', pointer: '/browserName', value: { literal: 'W3I Development Browser' } },
        {
          file: 'install.sh',
          kind: 'replace-literal',
          find: 'APP_NAME="W3I"',
          replace: `APP_NAME="${W3I_DEVELOP_PRODUCT_NAME}"`,
          required: true,
        },
      ],
      gate: [
        { kind: 'json', file: 'products/w3i/profile.json', pointer: '/appId', equals: W3I_DEVELOP_BUNDLE_ID },
        { kind: 'json', file: 'products/w3i/profile.json', pointer: '/appId', notEquals: [W3I_RELEASE_BUNDLE_ID] },
      ],
    }
    : {
      bundleId: CORTEX_DEVELOP_BUNDLE_ID,
      productName: CORTEX_DEVELOP_PRODUCT_NAME,
      edits: [
        { file: 'package.json', kind: 'json-set', pointer: '/build/appId', value: '@bundleId' },
        { file: 'package.json', kind: 'json-set', pointer: '/build/productName', value: '@productName' },
        {
          file: 'install.sh',
          kind: 'replace-literal',
          find: 'APP_NAME="Cortex"',
          replace: `APP_NAME="${CORTEX_DEVELOP_PRODUCT_NAME}"`,
          required: true,
        },
      ],
      gate: [
        { kind: 'json', file: 'package.json', pointer: '/build/appId', equals: CORTEX_DEVELOP_BUNDLE_ID },
        { kind: 'json', file: 'package.json', pointer: '/build/appId', notEquals: ['com.local.cortex'] },
      ],
    },
  branding: {
    profile: IS_W3I ? 'products/w3i/profile.json' : 'products/cortex/profile.json',
    webLogo: 'public/app-logo.png',
  },
  preflight: {
    requiredFiles: ['release-macos-local.sh', 'install.sh', 'package.json', 'version.json', 'bun.lock', 'setup.command', ...(IS_W3I ? ['products/w3i/profile.json'] : [])],
    // The release driver runs `bun install` and `bun run` for the whole build; a
    // missing bun otherwise only shows up as "env: bun: No such file" mid-build.
    requiredCommands: [{ label: 'Bun', command: 'bun', args: ['--version'], severity: 'required' }],
    minFreeKb: 25 * 1024 * 1024,
    capabilities: ['dmg', 'signing'],
    // The macOS .app/dmg is still built and published locally. A Windows
    // release comes from the manually dispatched
    // .github/workflows/release-windows.yml instead — see lib/builder/release-plan.ts.
    hostPlatforms: IS_W3I ? ['darwin'] : ['darwin', 'win32'],
  },
  dev: {
    packageScript: 'electron:dev',
    command: { bin: 'bun', args: ['run', 'electron:dev'] },
    // A checkout's branch no longer says which product it is once Builder has
    // reset its history, so name the product outright.
    ...(IS_W3I ? { env: { APP_PRODUCT_ID: 'w3i' } } : {}),
    // W3I's development range comes from its product profile.
    portRange: IS_W3I ? [33000, 33999] : [31000, 31999],
    portEnvVar: 'PORT',
    readyPattern: String.raw`Next\.js ready — starting Electron`,
    // The window's first API call: the renderer loaded, so main.js ran.
    appReadyPattern: String.raw`GET /api/status \d{3}`,
    // Electron keeps a broken main process alive behind an error dialog, so
    // its load error — or the launcher seeing Electron quit — is the failure.
    failPattern: String.raw`App threw an error during load|A JavaScript error occurred in the main process|\[electron:dev\] (?:electron|next) exited \(`,
  },
  build: {
    steps: [
      { phase: 'Installing dependencies', command: 'bun', args: ['install', '--frozen-lockfile'], env: { PYAUTOGUI_PYTHON: '/nonexistent' } },
      {
        phase: IS_W3I ? 'Building W3I for Apple Silicon and Intel' : 'Building Cortex for Apple Silicon and Intel',
        command: 'bun',
        args: ['run', 'dist:dir:both'],
        env: {
          NODE_OPTIONS: '--max-old-space-size=8192',
          CSC_IDENTITY_AUTO_DISCOVERY: 'false',
          ...(IS_W3I ? { APP_PRODUCT_ID: 'w3i' } : {}),
        },
        signedEnv: { CSC_IDENTITY_AUTO_DISCOVERY: 'true' },
        // dist:dir:both is this script with --arch both; a single-architecture
        // release runs it directly (npm-style extra args would make it --arch twice).
        singleArch: {
          arm64: { phase: IS_W3I ? 'Building W3I for Apple Silicon' : 'Building Cortex for Apple Silicon', command: 'node', args: ['scripts/build-macos-architectures.mjs', '--arch', 'arm64'] },
          x64: { phase: IS_W3I ? 'Building W3I for Intel' : 'Building Cortex for Intel', command: 'node', args: ['scripts/build-macos-architectures.mjs', '--arch', 'x64'] },
        },
      },
    ],
  },
  versionStamp: {
    file: 'version.json',
    fields: ['tag', 'commit', 'builtAt', 'publishRepo'],
    verifyEmbedded: {
      artifact: IS_W3I ? 'W3I-arm64.zip' : 'Cortex-arm64.zip',
      artifacts: [IS_W3I ? 'W3I-x64.zip' : 'Cortex-x64.zip'],
      memberTemplate: '{appBasename}/Contents/Resources/standalone/version.json',
      field: 'tag',
    },
  },
  artifacts: [
    { kind: 'app-zip', name: IS_W3I ? 'W3I-arm64.zip' : 'Cortex-arm64.zip', arch: 'arm64', findGlob: 'dist-electron/mac-arm64/*.app', required: true },
    { kind: 'app-zip', name: IS_W3I ? 'W3I-x64.zip' : 'Cortex-x64.zip', arch: 'x64', findGlob: 'dist-electron/mac/*.app', required: true },
    {
      kind: 'tar',
      name: 'support.tar.gz',
      include: ['bot', 'subscriber', 'scripts', 'package.json', 'bun.lock', 'setup.command', 'start.command', 'start-bot.command', 'codex-email.sh'],
      required: true,
    },
  ],
  bundledAssets: [
    { bundledName: 'install.sh', uploadName: 'install.sh' },
  ],
  dmgArtifactName: IS_W3I ? 'W3I-Installer.dmg' : 'Cortex-Installer.dmg',
  // The name the DMG builder script writes (its volume name on w3i-main).
  dmgBuiltName: IS_W3I ? 'W3I Installer.dmg' : 'Cortex AI Installer.dmg',
  cleanupPaths: ['dist-electron', '.next', IS_W3I ? 'W3I-arm64.zip' : 'Cortex-arm64.zip', IS_W3I ? 'W3I-x64.zip' : 'Cortex-x64.zip', 'support.tar.gz'],
};

export function envOverride(envVar: string | undefined): string {
  if (!envVar) return '';
  return process.env[envVar]?.trim() || '';
}

export function targetWorkspaceRoot(target: BuilderTarget): string {
  return envOverride(target.workspace.rootEnvVar) || target.workspace.root;
}

export function targetWorkspacePath(target: BuilderTarget): string {
  return envOverride(target.workspace.pathEnvVar)
    || path.join(targetWorkspaceRoot(target), target.workspace.directoryName);
}

function canonicalWorkspacePath(directory: string): string {
  const resolved = path.resolve(directory);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    // The workspace may not have been cloned yet. Comparing resolved paths
    // still keeps the rule deterministic without treating a missing directory
    // as a different configured workspace.
    return resolved;
  }
}

/** Whether a session is rooted in Builder's user-owned Develop checkout for this target. */
export function isTargetWorkspace(target: BuilderTarget, directory: string | null | undefined): boolean {
  return typeof directory === 'string'
    && directory.trim().length > 0
    && canonicalWorkspacePath(directory) === canonicalWorkspacePath(targetWorkspacePath(target));
}

/** Whether a session is rooted in Builder's user-owned Develop checkout. */
export function isCortexDevelopWorkspace(directory: string | null | undefined): boolean {
  return isTargetWorkspace(CORTEX_BUILDER_TARGET, directory);
}

const GIT_ASKPASS_HELPER = path.join(CORTEX_DEVELOP_ROOT, '.git-askpass.sh');

export function resolveGit(): string | null {
  const gitBin = process.platform === 'win32' ? 'git.exe' : 'git';
  const candidates = process.platform === 'win32'
    ? [
      'C:\\Program Files\\Git\\bin\\git.exe',
      'C:\\Program Files\\Git\\cmd\\git.exe',
      'C:\\Program Files (x86)\\Git\\bin\\git.exe',
      'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
      ...String(process.env.PATH || '')
        .split(path.delimiter)
        .filter(Boolean)
        .map((entry) => path.join(entry, gitBin)),
    ]
    : [
      '/usr/bin/git',
      '/opt/homebrew/bin/git',
      '/usr/local/bin/git',
      ...String(process.env.PATH || '')
        .split(path.delimiter)
        .filter(Boolean)
        .map((entry) => path.join(entry, gitBin)),
    ];
  return candidates.find((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  }) || null;
}

/** The release driver is a bash script. macOS/Linux always have /bin/bash;
 *  Windows needs Git for Windows' bundled bash.exe found instead. */
export function resolveBash(): string | null {
  if (process.platform !== 'win32') {
    return fs.existsSync('/bin/bash') ? '/bin/bash' : null;
  }
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe',
    ...String(process.env.PATH || '')
      .split(path.delimiter)
      .filter(Boolean)
      .map((entry) => path.join(entry, 'bash.exe')),
  ];
  return candidates.find((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  }) || null;
}

export function resolveTargetBun(): string | null {
  const candidates = [
    path.join(os.homedir(), '.bun', 'bin', process.platform === 'win32' ? 'bun.exe' : 'bun'),
    '/opt/homebrew/bin/bun',
    '/usr/local/bin/bun',
    ...String(process.env.PATH || '')
      .split(path.delimiter)
      .filter(Boolean)
      .map((entry) => path.join(entry, process.platform === 'win32' ? 'bun.exe' : 'bun')),
  ];
  return candidates.find((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  }) || null;
}

export const resolveCortexDevelopBun = resolveTargetBun;

/** Environment shared by dependency installation and the MCP development-app
 * launcher. It intentionally excludes Cortex/App Store/GitHub credentials from
 * package lifecycle scripts and the separately launched development app. */
export function targetCommandEnv(_target: BuilderTarget): NodeJS.ProcessEnv {
  const bun = resolveTargetBun();
  const env: NodeJS.ProcessEnv = {
    HOME: process.env.HOME,
    USER: process.env.USER,
    LOGNAME: process.env.LOGNAME,
    SHELL: process.env.SHELL,
    TMPDIR: process.env.TMPDIR,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    ...(process.platform === 'win32' ? {
      SystemRoot: process.env.SystemRoot,
      WINDIR: process.env.WINDIR,
      ComSpec: process.env.ComSpec,
      USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
    } : {}),
    LANG: process.env.LANG,
    LC_ALL: process.env.LC_ALL,
    HTTP_PROXY: process.env.HTTP_PROXY,
    HTTPS_PROXY: process.env.HTTPS_PROXY,
    NO_PROXY: process.env.NO_PROXY,
    ELECTRON_MIRROR: process.env.ELECTRON_MIRROR,
    ELECTRON_GET_USE_PROXY: process.env.ELECTRON_GET_USE_PROXY,
    BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR,
    PATH: [bun ? path.dirname(bun) : '', process.env.PATH || ''].filter(Boolean).join(path.delimiter),
    NODE_ENV: 'development',
  };
  return env;
}

export function cortexDevelopCommandEnv(): NodeJS.ProcessEnv {
  return targetCommandEnv(CORTEX_BUILDER_TARGET);
}

function runDevelopCommand(command: string, args: string[], workspace: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      cwd: workspace,
      // `bun install` runs the source's postinstall setup script, which would
      // otherwise write ~/.cortex-ai-sessions.env with CORTEX_PROJECT_DIR set to
      // this Develop checkout: the installed Cortex would then keep its
      // settings and sessions inside the source, where Reset's `git clean`
      // deletes them. Both flags make setup.command/setup.ps1 skip the config.
      env: { ...targetCommandEnv(CORTEX_BUILDER_TARGET), CI: '1', CORTEX_BUILDER_RELEASE: '1' },
      encoding: 'utf8',
      timeout: 10 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || '').trim() || `${path.basename(command)} ${args.join(' ')} failed`));
        return;
      }
      resolve();
    });
  });
}

/**
 * `bun install` runs the source's `prepare` script, which points git at
 * `.githooks/`: Cortex's own "@thisiscortex.com only" commit and push check.
 * A Builder checkout is the user's own repository, so that check must not stay.
 * Only that exact setting is removed; hooks the user configured are kept.
 */
export async function removeUpstreamGitHooks(workspace: string): Promise<void> {
  const git = resolveGit();
  if (!git) return;
  const configured = await runGit(git, '', ['config', '--local', '--get', 'core.hooksPath'], workspace).catch(() => '');
  if (configured.trim() !== '.githooks') return;
  await runGit(git, '', ['config', '--local', '--unset-all', 'core.hooksPath'], workspace);
}

export async function installTargetDependencies(
  target: BuilderTarget,
  log: (line: string) => void = () => {},
): Promise<void> {
  const bun = resolveTargetBun();
  if (!bun) throw new Error('Bun is required to install and run the development app.');
  const workspace = targetWorkspaceIfReady(target);
  if (!workspace) throw new Error('The source workspace is not ready for dependency installation.');
  log(`[${target.displayName}] Installing source dependencies with bun install --frozen-lockfile.`);
  try {
    await runDevelopCommand(bun, ['install', '--frozen-lockfile'], workspace);
  } catch (error) {
    // The checked-in bun.lock is written by the release's pinned Bun. A newer Bun
    // saves a different lockfile format and then reports that lock as changed under
    // --frozen-lockfile, so the install fails for a reason the user cannot act on.
    // Retry once against the same lock without freezing it; any other failure
    // (network, a broken package) fails again and is reported from the retry.
    if (!/frozen/i.test(error instanceof Error ? error.message : String(error))) throw error;
    log(`[${target.displayName}] Bun rejected the frozen lockfile (likely a newer lockfile format); retrying with bun install.`);
    await runDevelopCommand(bun, ['install'], workspace);
  }
  await removeUpstreamGitHooks(workspace);
  log(`[${target.displayName}] Source dependencies are installed.`);
}

export async function installCortexDevelopDependencies(
  log: (line: string) => void = () => {},
): Promise<void> {
  return installTargetDependencies(CORTEX_BUILDER_TARGET, log);
}

function writeGitAskPassHelper(target: BuilderTarget): void {
  const root = targetWorkspaceRoot(target);
  fs.mkdirSync(root, { recursive: true });
  const helper = path.join(root, '.git-askpass.sh');
  if (fs.existsSync(helper) && fs.lstatSync(helper).isSymbolicLink()) {
    throw new Error('The Builder develop Git helper must not be a symbolic link.');
  }
  fs.writeFileSync(
    helper,
    [
      '#!/bin/sh',
      'case "$1" in',
      '  *Username*) printf \'%s\\n\' \'x-access-token\' ;;',
      '  *Password*) printf \'%s\\n\' "$CORTEX_GITHUB_INSTALLATION_TOKEN" ;;',
      '  *) exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
    { mode: 0o700 },
  );
  fs.chmodSync(helper, 0o700);
}

function runGit(git: string, token: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(git, ['-c', 'credential.helper=', '-c', 'credential.useHttpPath=true', ...args], {
      cwd,
      env: {
        ...process.env,
        GIT_ASKPASS: GIT_ASKPASS_HELPER,
        GIT_TERMINAL_PROMPT: '0',
        CORTEX_GITHUB_INSTALLATION_TOKEN: token,
      },
      encoding: 'utf8',
      timeout: 300_000,
      maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || '').trim() || `Git command failed: git ${args[0]}`));
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

export interface CortexDevelopSyncResult {
  workspace: string;
  state: 'cloned' | 'updated' | 'already-current' | 'kept-local-changes' | 'diverged' | 'no-upstream';
  commit: string | null;
}

export type TargetSyncResult = CortexDevelopSyncResult;

function jsonPointerSet(obj: Record<string, unknown>, pointer: string, value: string): void {
  const segments = pointer.split('/').filter(Boolean);
  let cursor: Record<string, unknown> = obj;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const next = cursor[segments[i]];
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      throw new Error(`Could not prepare the development bundle identity: package.json has no ${segments.slice(0, i + 1).join('.')} configuration.`);
    }
    cursor = next as Record<string, unknown>;
  }
  cursor[segments[segments.length - 1]] = value;
}

export function customizeTargetAppIdentity(target: BuilderTarget, workspace: string): void {
  const identity = target.identity;
  if (!identity) return;
  const resolveEditValue = (value: IdentityEditValue): string => {
    if (typeof value === 'object') return value.literal;
    return value === '@bundleId' ? identity.bundleId : identity.productName;
  };

  for (const edit of identity.edits) {
    const filePath = path.join(workspace, edit.file);
    if (edit.kind === 'json-set') {
      let stat: fs.Stats;
      let json: Record<string, unknown>;
      try {
        stat = fs.lstatSync(filePath);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${edit.file} is not a regular file`);
        json = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
      } catch (error) {
        throw new Error(`Could not prepare the development bundle identity: ${error instanceof Error ? error.message : `${edit.file} is unreadable`}`);
      }
      jsonPointerSet(json, edit.pointer, resolveEditValue(edit.value));
      const temporaryPath = `${filePath}.cortex-develop-${process.pid}-${Date.now()}`;
      try {
        fs.writeFileSync(temporaryPath, `${JSON.stringify(json, null, 2)}\n`, {
          encoding: 'utf8',
          flag: 'wx',
          mode: stat.mode & 0o777,
        });
        fs.renameSync(temporaryPath, filePath);
      } finally {
        try {
          fs.unlinkSync(temporaryPath);
        } catch {}
      }
    } else {
      let content: string;
      try {
        content = fs.readFileSync(filePath, 'utf8');
      } catch (error) {
        throw new Error(`Could not prepare the development identity: ${error instanceof Error ? error.message : `${edit.file} is unreadable`}`);
      }
      if (!content.includes(edit.find)) {
        if (edit.required) {
          throw new Error(`Could not prepare the development install name: ${edit.file} has an unexpected value.`);
        }
        continue;
      }
      content = content.replace(edit.find, edit.replace);
      const stat = fs.statSync(filePath);
      fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: stat.mode & 0o777 || 0o755 });
    }
  }
}

/** After the install pulls the source, the checkout becomes the user's own
 *  project: Builder connects it to their GitHub repository on the next step, so
 *  it must not keep Cortex's upstream history or the `origin` that points at
 *  it. The working tree is left untouched and re-committed as the first commit
 *  of their repository.
 *
 *  The new history is built in a sibling staging directory and only then
 *  swapped in for `.git`, so the workspace is never without a repository:
 *  Builder treats a missing `.git` as "not installed", and a failed reset must
 *  leave the previous history in place rather than an empty folder. */
// Where Builder remembers which upstream commit a checkout was cut from (and
// which source flow made it). It lives inside `.git`, so it is never pushed.
export { UPSTREAM_STATE_FILE };

export async function resetTargetWorkspaceHistory(target: BuilderTarget, workspace: string, upstreamBase?: string): Promise<void> {
  const git = resolveGit();
  if (!git) {
    throw new Error('Git is required to reset the source history.');
  }
  const gitDir = path.join(workspace, '.git');
  const stat = fs.lstatSync(gitDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error('Could not reset the source history: .git is not a regular directory.');
  }
  // Siblings of the workspace: same filesystem (rename stays atomic) and
  // outside the tree that `git add -A` commits.
  const suffix = `${process.pid}-${Date.now()}`;
  const parent = path.dirname(workspace);
  const name = path.basename(workspace);
  const stagingDir = path.join(parent, `.${name}.git-reset-${suffix}`);
  const previousDir = path.join(parent, `.${name}.git-previous-${suffix}`);
  const staged = (args: string[]) => runGit(git, '', [`--git-dir=${stagingDir}`, `--work-tree=${workspace}`, ...args], workspace);
  try {
    // A bare init writes no core.worktree; turning it non-bare afterwards
    // gives the same config a plain `git init` inside the workspace would.
    await runGit(git, '', ['init', '--bare', '-b', 'main', stagingDir], parent);
    await staged(['config', 'core.bare', 'false']);
    await staged(['config', 'core.logallrefupdates', 'true']);
    await staged(['add', '-A']);
    await staged([
      '-c', 'user.name=Cortex Builder',
      '-c', 'user.email=cortex-builder@users.noreply.github.com',
      '-c', 'commit.gpgsign=false',
      'commit', '-m', `${target.displayName} source`,
    ]);
    // The squashed history keeps no link to upstream; without this the later
    // three-way merge of upstream changes would have to guess its starting point.
    if (upstreamBase && /^[a-f0-9]{40}$/i.test(upstreamBase)) {
      fs.writeFileSync(
        path.join(stagingDir, UPSTREAM_STATE_FILE),
        `${JSON.stringify({ base: upstreamBase, branch: target.source.officialBranch, pending: null })}\n`,
        { mode: 0o600 },
      );
    }
    fs.renameSync(gitDir, previousDir);
    try {
      fs.renameSync(stagingDir, gitDir);
    } catch (error) {
      fs.renameSync(previousDir, gitDir);
      throw error;
    }
  } finally {
    for (const leftover of [stagingDir, previousDir]) {
      try {
        if (fs.existsSync(leftover)) removeInstallTree(leftover);
      } catch {
        // A leftover sibling is harmless; the workspace itself is consistent.
      }
    }
  }
}

/** The fork flow's counterpart of resetTargetWorkspaceHistory: upstream
 *  history stays (the user's GitHub repository will be a fork that shares it),
 *  every remote is dropped because Builder pushes and fetches through its own
 *  temporary remotes, and the development identity becomes one Builder commit
 *  on top of the official one. */
export async function prepareForkCheckout(target: BuilderTarget, workspace: string, upstreamBase: string): Promise<void> {
  const git = resolveGit();
  if (!git) {
    throw new Error('Git is required to prepare the source.');
  }
  // No remote survives: not `origin`, nor a sync remote left by an earlier
  // checkout that a source clean replaced in place.
  const remotes = (await runGit(git, '', ['remote'], workspace)).split('\n').map((line) => line.trim()).filter(Boolean);
  for (const remote of remotes) {
    await runGit(git, '', ['remote', 'remove', remote], workspace).catch(() => '');
  }
  await runGit(git, '', ['checkout', '-B', 'main'], workspace);
  await runGit(git, '', ['add', '-A'], workspace);
  const changed = await runGit(git, '', ['diff', '--cached', '--name-only'], workspace);
  if (changed) {
    await runGit(git, '', [
      '-c', 'user.name=Cortex Builder',
      '-c', 'user.email=cortex-builder@users.noreply.github.com',
      '-c', 'commit.gpgsign=false',
      'commit', '-m', `Use the ${target.displayName} development app identity`,
    ], workspace);
  }
  writeInitialUpstreamState(workspace, upstreamBase, target.source.officialBranch, 'fork');
}

/** Clones a target's source once, installs its pinned dependencies, and
 *  detaches it from upstream. Ordinary repair leaves an existing user checkout
 *  alone; only the separately confirmed source-clean flow may discard it. */
export async function syncTargetWorkspace(
  target: BuilderTarget,
  log: (line: string) => void = () => {},
): Promise<TargetSyncResult> {
  const git = resolveGit();
  if (!git) {
    throw new Error('Git is required to download the source. Install Git or Xcode Command Line Tools and retry.');
  }
  const workspace = targetWorkspacePath(target);
  if (fs.existsSync(workspace) && !isCheckout(workspace)) {
    throw new Error(`${workspace} exists but is not a Git checkout. Move it aside and retry.`);
  }

  writeGitAskPassHelper(target);
  const credentialAppId = envOverride(target.source.credentialAppIdEnvVar) || target.source.credentialAppId;
  const ref = envOverride(target.source.refEnvVar) || target.source.ref;
  // Local-testing-only: a compiled-in repositoryUrlEnvVar lets a developer
  // point Builder at a personal fork behind a test GitHub App before the
  // production app is installed on the real upstream repository. Nothing
  // caller-controlled reaches this — only a shell environment variable named
  // by the compiled-in target.
  const repositoryUrl = officialCloneUrl(target);
  let token = '';
  try {
    const fresh = !isCheckout(workspace);
    // Only a new checkout picks a flow; an existing one keeps its own.
    const mode: SourceMode = fresh ? await resolveSourceMode(target) : workspaceSourceMode(workspace);
    // A public upstream is cloned anonymously; only the private flow needs the
    // thisiscortex-minted read token.
    if (mode === 'private') {
      try {
        token = (await requestGitHubSourceCredential(credentialAppId)).token;
      } catch (error) {
        throw new Error(`${error instanceof Error ? error.message : 'Could not authorize the source download.'} (app id "${credentialAppId}")`);
      }
    }

    if (fresh) {
      log(`[${target.displayName}] Downloading the source into ${workspace}${mode === 'fork' ? ' (public source: keeping its history for your fork)' : ''}.`);
      fs.mkdirSync(targetWorkspaceRoot(target), { recursive: true });
      try {
        await runGit(git, token, [
          'clone',
          ...(ref ? ['--branch', ref] : []),
          repositoryUrl,
          workspace,
        ]);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        // GitHub answers "not found" for a repository the token cannot read, so
        // say what actually needs fixing instead of repeating that.
        throw /not found|Repository not found/i.test(message)
          ? new Error(`The source download token (app id "${credentialAppId}") cannot read ${repositoryUrl}. Grant that app id access to the repository on thisiscortex.com, or set the app id override to one that has it.`)
          : error;
      }
      customizeTargetAppIdentity(target, workspace);
      if (target.identity) {
        log(`[${target.displayName}] Set the development app identity to ${target.identity.bundleId} (${target.identity.productName}).`);
      }
      const clonedFrom = await runGit(git, token, ['rev-parse', 'HEAD'], workspace);
      if (mode === 'fork') {
        await prepareForkCheckout(target, workspace, clonedFrom);
        log(`[${target.displayName}] Kept the upstream history; Builder forks ${officialRepository(target)} to your GitHub account on the first sync.`);
      } else {
        await resetTargetWorkspaceHistory(target, workspace, clonedFrom);
        log(`[${target.displayName}] Reset the source history so Builder can connect it to your GitHub repository.`);
      }
      await installTargetDependencies(target, log);
      const commit = await runGit(git, token, ['rev-parse', 'HEAD'], workspace);
      log(`[${target.displayName}] Source ready at ${commit.slice(0, 12)}.`);
      return { workspace, state: 'cloned', commit };
    }

    // A checkout prepared by this function has no `origin`: its history was
    // reset at install so Builder could connect it to the user's own GitHub
    // repository. There is nothing to pull, and the remotes it does have belong
    // to the user.
    const remotes = (await runGit(git, token, ['remote'], workspace)).split('\n').map((line) => line.trim());
    if (!remotes.includes('origin')) {
      const commit = await runGit(git, token, ['rev-parse', 'HEAD'], workspace);
      log(`[${target.displayName}] Your source is your own repository now; skipping the update.`);
      return { workspace, state: 'no-upstream', commit };
    }

    await runGit(git, token, ['fetch', 'origin'], workspace);
    const dirty = await runGit(git, token, ['status', '--porcelain'], workspace);
    if (dirty) {
      const commit = await runGit(git, token, ['rev-parse', 'HEAD'], workspace);
      log(`[${target.displayName}] Kept your uncommitted source changes; skipping the update.`);
      return { workspace, state: 'kept-local-changes', commit };
    }
    const before = await runGit(git, token, ['rev-parse', 'HEAD'], workspace);
    // Follow whichever branch the user has checked out, not a pinned ref.
    let upstream = '';
    try {
      upstream = await runGit(git, token, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], workspace);
    } catch {
      log(`[${target.displayName}] Your source branch has no upstream; skipping the update.`);
      return { workspace, state: 'no-upstream', commit: before };
    }
    try {
      await runGit(git, token, ['merge', '--ff-only', upstream], workspace);
    } catch {
      log(`[${target.displayName}] Your source has local commits; skipping the update.`);
      return { workspace, state: 'diverged', commit: before };
    }
    const after = await runGit(git, token, ['rev-parse', 'HEAD'], workspace);
    log(after === before
      ? `[${target.displayName}] Source is already up to date.`
      : `[${target.displayName}] Updated the source to ${after.slice(0, 12)}.`);
    return {
      workspace,
      state: after === before ? 'already-current' : 'updated',
      commit: after,
    };
  } finally {
    token = '';
  }
}

export async function syncCortexDevelopWorkspace(
  log: (line: string) => void = () => {},
): Promise<CortexDevelopSyncResult> {
  return syncTargetWorkspace(CORTEX_BUILDER_TARGET, log);
}

export function targetWorkspaceIfReady(target: BuilderTarget): string | null {
  const workspace = targetWorkspacePath(target);
  return isCheckout(workspace) ? workspace : null;
}

// ── Back-compat wrappers ─────────────────────────────────────────────────
// Kept for existing callers (lib/builder/source-clean.ts and others still
// reference these names) and for scripts/verify-cortex-builder-appstore.ts,
// which greps this file's source for the exact literal calls below.

export function customizeCortexDevelopAppIdentity(workspace: string): void {
  customizeTargetAppIdentity(CORTEX_BUILDER_TARGET, workspace);
}

export async function resetCortexDevelopWorkspaceHistory(workspace: string): Promise<void> {
  await resetTargetWorkspaceHistory(CORTEX_BUILDER_TARGET, workspace);
}

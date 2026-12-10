// Prepares a mini app's own folder for release. Builder generates the packaging
// files (kit.ts) into that folder, which becomes — or already is — its Git
// repository, commits and leaves it to be pushed; no copy of the app is kept
// elsewhere. Because the folder is the user's, nothing they wrote is replaced and
// a commit that would publish a secret is refused. Each release is built in a
// temporary clean clone, so it builds exactly the commit the tag names.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensurePrivateDir } from '../store';
import { git, resolveUserPath, runCommand } from '../process';
import { inspectNativePackageContract } from '../../installed-apps/local-runtime/package-contract';
import type { NativeSourceManifest } from '../../installed-apps/local-runtime/types';
import { MINIAPP_CLI_SDK_VENDOR_DIR } from '../../installed-apps/cli-sdk-source';
import { TAURI_RECIPE } from '../../installed-apps/local-runtime/tauri';
import { miniAppCliWiringProblem } from './cli-wiring';
import { MINI_APP_KIT_ELECTRON, MINI_APP_KIT_VERSION, detectMiniAppRuntime, writeMiniAppKit, type MiniAppKitInput } from './kit';
import { miniAppWorkspaceDir } from './target';
import { writeMiniAppIcon } from './icon';

const MAX_FILES = 5_000;
const MAX_BYTES = 200 * 1024 * 1024;
const SECRET_PATTERNS = [/^\.env(?!\.(?:example|sample|template)$)(\.|$)/i, /^\.npmrc$/i, /\.(pem|p8|p12|key)$/i];
const COMMIT_IDENTITY = ['-c', 'user.name=Cortex Builder', '-c', 'user.email=builder@cortex.local', '-c', 'commit.gpgsign=false'];
const FOREIGN_LOCKFILES = ['bun.lockb', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock'];

export class MiniAppSourceError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

const isSecret = (file: string) => SECRET_PATTERNS.some((pattern) => pattern.test(path.posix.basename(file)));

/** Dependency-free env for the lockfile step: no GitHub token reaches a package manager. */
function installEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: resolveUserPath() };
  for (const key of Object.keys(env)) if (/^(?:CORTEX_BUILDER_|GIT_ASKPASS|GH_|GITHUB_)/.test(key)) delete env[key];
  return env;
}

/** The app folder, refused when it is too broad to be turned into a repository. */
function appFolder(projectDir: string): string {
  if (!fs.statSync(projectDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new MiniAppSourceError('The mini app folder no longer exists', 'MINI_APP_SOURCE_MISSING');
  }
  const dir = fs.realpathSync(projectDir);
  const home = fs.realpathSync(os.homedir());
  if (dir === path.parse(dir).root || home === dir || home.startsWith(`${dir}${path.sep}`)
    || ['Desktop', 'Documents', 'Downloads'].some((name) => dir === path.join(home, name))) {
    throw new MiniAppSourceError('This folder holds much more than one app. Move the mini app into its own folder first.', 'MINI_APP_FOLDER_TOO_BROAD');
  }
  return dir;
}

/** The project's package.json, or null for a plain HTML app. */
function readPackage(dir: string): Record<string, unknown> | null {
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* reported below */ }
  throw new MiniAppSourceError('package.json is not valid JSON', 'MINI_APP_PACKAGE_INVALID');
}

/** The package contract both native runtimes share: Bun, a lockfile, and the two Cortex entry scripts. */
function contractProblems(dir: string, packageJson: Record<string, unknown>): string[] {
  const manifest = { entry: 'index.html', files: [{ path: 'bun.lock' }], packageJson } as unknown as NativeSourceManifest;
  const wanted = new Set(['package-manager', 'cortex-build-script', 'cortex-run-script']);
  return inspectNativePackageContract(manifest).checks.filter((check) => wanted.has(check.id) && check.state !== 'pass').map((check) => check.detail);
}

function electronProblems(dir: string, packageJson: Record<string, unknown>): string[] {
  const problems = contractProblems(dir, packageJson);
  const electron = (packageJson.devDependencies as Record<string, unknown> | undefined)?.electron;
  const major = MINI_APP_KIT_ELECTRON.split('.')[0];
  if (typeof electron !== 'string' || !new RegExp(`^${major}\\.\\d+\\.\\d+$`).test(electron)) problems.push(`devDependencies.electron must be an exact ${major}.x.y version.`);
  if (packageJson.main !== 'electron/main.cjs' || !fs.existsSync(path.join(dir, 'electron', 'main.cjs'))) problems.push('package.json#main must be electron/main.cjs and that file must exist.');
  return problems;
}

function tauriProblems(dir: string, packageJson: Record<string, unknown>): string[] {
  const problems = contractProblems(dir, packageJson);
  const cli = ['dependencies', 'devDependencies'].map((field) => (packageJson[field] as Record<string, unknown> | undefined)?.['@tauri-apps/cli']).find((value) => typeof value === 'string');
  if (typeof cli !== 'string' || !new RegExp(`^${TAURI_RECIPE.tauriMajor}\\.\\d+\\.\\d+$`).test(cli)) problems.push(`@tauri-apps/cli must be an exact ${TAURI_RECIPE.tauriMajor}.x.y version.`);
  let config: { build?: { frontendDist?: unknown }; identifier?: unknown } | null = null;
  try { config = JSON.parse(fs.readFileSync(path.join(dir, 'src-tauri', 'tauri.conf.json'), 'utf8')); } catch { /* reported below */ }
  if (!config) problems.push('src-tauri/tauri.conf.json must exist and be valid JSON.');
  else if (config.build?.frontendDist !== TAURI_RECIPE.frontendDist) problems.push(`src-tauri/tauri.conf.json build.frontendDist must be ${TAURI_RECIPE.frontendDist}.`);
  if (!fs.existsSync(path.join(dir, 'src-tauri', 'Cargo.toml'))) problems.push('src-tauri/Cargo.toml is missing.');
  if (!fs.existsSync(path.join(dir, 'src-tauri', 'Cargo.lock')) && !fs.existsSync(path.join(dir, 'Cargo.lock'))) problems.push('Cargo.lock is missing: run cargo generate-lockfile in src-tauri.');
  return problems;
}

/** What Builder can package: a plain HTML app, an Electron project or a Tauri project in Cortex's native layout. */
function assertPackageable(dir: string, packageJson: Record<string, unknown> | null): void {
  const foreign = FOREIGN_LOCKFILES.filter((file) => fs.existsSync(path.join(dir, file)));
  const problems: string[] = [];
  if (foreign.length) problems.push(`Keep bun.lock only; remove ${foreign.join(', ')}.`);
  if (detectMiniAppRuntime(dir) === 'tauri') {
    if (!packageJson) problems.push('A Tauri mini app needs a package.json with the cortex:build and cortex:run scripts.');
    else problems.push(...tauriProblems(dir, packageJson));
  } else if (packageJson) {
    problems.push(...electronProblems(dir, packageJson));
  }
  if (problems.length) {
    throw new MiniAppSourceError(`This project is not in Cortex's native app layout yet. Ask the agent to adopt it. ${problems.join(' ')}`, 'MINI_APP_NOT_NATIVE');
  }
}

/** Refuses what must not reach GitHub, looking at what is staged and at the history a push would send. */
async function assertPublishable(dir: string): Promise<number> {
  const staged = (await git(dir, ['ls-files', '-s', '-z'])).stdout.split('\0').filter(Boolean)
    .map((line) => ({ mode: line.slice(0, 6), file: line.slice(line.indexOf('\t') + 1) }));
  const links = staged.filter((entry) => entry.mode === '120000').map((entry) => entry.file);
  if (links.length) throw new MiniAppSourceError(`Remove the symbolic links before releasing: ${links.slice(0, 5).join(', ')}`, 'MINI_APP_SYMLINK');
  const history = await git(dir, ['log', 'HEAD', '--no-renames', '--diff-filter=A', '--name-only', '--pretty=format:', '-z'])
    .then((result) => result.stdout.split(/[\0\n]/).filter(Boolean), () => [] as string[]);
  const secrets = [...new Set([...staged.map((entry) => entry.file), ...history].filter(isSecret))];
  if (secrets.length) {
    throw new MiniAppSourceError(`These files look like secrets and are in the app's Git history or staged for it: ${secrets.slice(0, 5).join(', ')}. Remove them from Git before releasing.`, 'MINI_APP_SECRET');
  }
  let bytes = 0;
  for (const entry of staged) bytes += fs.statSync(path.join(dir, entry.file), { throwIfNoEntry: false })?.size ?? 0;
  if (staged.length > MAX_FILES || bytes > MAX_BYTES) {
    throw new MiniAppSourceError('The mini app is too large to package (limit 5,000 files or 200 MB)', 'MINI_APP_TOO_LARGE');
  }
  return staged.length;
}

export interface PreparedMiniApp {
  /** The app's own folder, now a Git repository holding `commit`. */
  dir: string;
  commit: string;
  changed: boolean;
  files: number;
}

/** Generates the packaging files into the app folder, locks dependencies and commits. */
export async function prepareMiniAppSource(projectDir: string, input: MiniAppKitInput): Promise<PreparedMiniApp> {
  const dir = appFolder(projectDir);
  // What the folder holds decides how it is packaged, whatever the caller assumed.
  const kit: MiniAppKitInput = { ...input, runtime: detectMiniAppRuntime(dir) };
  const packageJson = readPackage(dir);
  assertPackageable(dir, packageJson);
  if (!fs.existsSync(path.join(dir, kit.entry))) {
    throw new MiniAppSourceError(`The app entry ${kit.entry} is missing`, 'MINI_APP_ENTRY_MISSING');
  }
  // The CLI SDK is an Electron main-process feature: a Tauri app has no window.cortexApp to replace.
  const unwired = kit.runtime === 'tauri' ? null : miniAppCliWiringProblem(dir);
  if (unwired) throw new MiniAppSourceError(unwired, 'MINI_APP_CORTEX_AI_ONLY');
  // The folder's own repository, never a parent's: the push must hold this app only.
  if (!fs.existsSync(path.join(dir, '.git'))) await git(dir, ['init', '-b', 'main']);
  writeMiniAppKit(dir, kit, packageJson);
  await writeMiniAppIcon(dir, kit);
  // The lockfile makes the release build frozen. Existing resolutions are kept and
  // node_modules is left alone.
  await runCommand('bun', ['install', '--lockfile-only', '--ignore-scripts'], { cwd: dir, env: installEnv() });
  await git(dir, ['add', '-A']);
  // The app's own ignore rules must not leave the vendored SDK out of the release.
  if (kit.runtime !== 'tauri') await git(dir, ['add', '-f', '--', MINIAPP_CLI_SDK_VENDOR_DIR]);
  let files: number;
  try {
    files = await assertPublishable(dir);
  } catch (error) {
    // Unstage, so a refused file cannot slip into the user's next commit.
    await git(dir, ['reset', '--quiet']).catch(() => git(dir, ['rm', '-r', '--cached', '--quiet', '.']).catch(() => undefined));
    throw error;
  }
  const dirty = (await git(dir, ['status', '--porcelain'])).stdout.trim();
  if (dirty) await git(dir, [...COMMIT_IDENTITY, 'commit', '--no-verify', '-m', `Sync mini app source (Cortex Builder kit v${MINI_APP_KIT_VERSION})`]);
  const commit = (await git(dir, ['rev-parse', 'HEAD'])).stdout.trim();
  return { dir, commit, changed: Boolean(dirty), files };
}

/**
 * A fresh clone of the app folder at `commit`, tagged there: the release build's
 * workspace. The tag is made in the clone, never in the user's repository.
 */
export async function prepareMiniAppWorkspace(targetId: string, projectDir: string, commit: string, tag: string): Promise<string> {
  const workspace = miniAppWorkspaceDir(targetId);
  fs.rmSync(workspace, { recursive: true, force: true });
  ensurePrivateDir(path.dirname(workspace));
  await runCommand('git', ['clone', '--quiet', '--no-hardlinks', projectDir, workspace], { env: installEnv() });
  await git(workspace, ['checkout', '--quiet', '--detach', commit]);
  await git(workspace, ['tag', '--force', tag, commit]);
  return workspace;
}

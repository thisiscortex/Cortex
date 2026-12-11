import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findManagedPython, MANAGED_PYTHON_ENV } from './python-runtime';
import { findManagedFfmpeg, MANAGED_FFMPEG_ENV } from './ffmpeg-runtime';
import { findManagedUv, MANAGED_UV_ENV } from './uv-runtime';

export const APPSTORE_NODE_RUNTIME_ENV = 'CORTEX_APPSTORE_NODE_RUNTIME_DIR';
export const APPSTORE_NODE_VERSION = '24.22.2';
export const APPSTORE_NODE_MANIFEST = 'cortex-appstore-node.json';

interface AppStoreNodeManifest {
  schemaVersion: 1;
  version: string;
  target: string;
  files: {
    node: string;
    npmCli: string;
    npxCli: string;
    license: string;
  };
  sha256: {
    node: string;
    npmCli: string;
    npxCli: string;
  };
}

export interface AppStoreNodeRuntime {
  root: string;
  version: string;
  nodeBin: string;
  npmCli: string;
  npxCli: string;
  binDir: string;
}

export interface AppStoreRuntimeInvocation {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

const SHA256 = /^[0-9a-f]{64}$/;
const SAFE_RELATIVE = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._+@\/-]+$/;
const cache = new Map<string, AppStoreNodeRuntime>();

export class AppStoreNodeRuntimeError extends Error {
  readonly code = 'managed_node_runtime_invalid';

  constructor(message = 'The bundled App Store Node runtime is missing or damaged. Update or reinstall the desktop app, then try again.') {
    super(message);
    this.name = 'AppStoreNodeRuntimeError';
  }
}

function sha256File(file: string): string {
  const hash = crypto.createHash('sha256');
  const descriptor = fs.openSync(file, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    while (true) {
      const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (bytes === 0) break;
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest('hex');
}

function expectedTarget(platform: NodeJS.Platform, arch: string): string {
  return `${platform}-${arch}`;
}

function resolveRuntimeFile(root: string, relative: unknown, label: string, platform: NodeJS.Platform): string {
  if (typeof relative !== 'string' || !SAFE_RELATIVE.test(relative)) throw new AppStoreNodeRuntimeError();
  const absolute = path.resolve(root, ...relative.split('/'));
  const relation = path.relative(root, absolute);
  if (!relation || relation === '..' || relation.startsWith(`..${path.sep}`) || path.isAbsolute(relation)) {
    throw new AppStoreNodeRuntimeError();
  }
  let stat: fs.Stats;
  try { stat = fs.lstatSync(absolute); } catch { throw new AppStoreNodeRuntimeError(); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new AppStoreNodeRuntimeError();
  if (label === 'node' && platform !== 'win32' && (stat.mode & 0o111) === 0) throw new AppStoreNodeRuntimeError();
  return absolute;
}

function readRuntime(root: string, platform: NodeJS.Platform, arch: string): AppStoreNodeRuntime {
  const manifestFile = path.join(root, APPSTORE_NODE_MANIFEST);
  let raw: unknown;
  try {
    const stat = fs.lstatSync(manifestFile);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) throw new AppStoreNodeRuntimeError();
    raw = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  } catch (error) {
    if (error instanceof AppStoreNodeRuntimeError) throw error;
    throw new AppStoreNodeRuntimeError();
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppStoreNodeRuntimeError();
  const manifest = raw as Partial<AppStoreNodeManifest>;
  if (
    manifest.schemaVersion !== 1
    || manifest.version !== APPSTORE_NODE_VERSION
    || manifest.target !== expectedTarget(platform, arch)
    || !manifest.files || !manifest.sha256
  ) throw new AppStoreNodeRuntimeError();

  const nodeBin = resolveRuntimeFile(root, manifest.files.node, 'node', platform);
  const npmCli = resolveRuntimeFile(root, manifest.files.npmCli, 'npm', platform);
  const npxCli = resolveRuntimeFile(root, manifest.files.npxCli, 'npx', platform);
  resolveRuntimeFile(root, manifest.files.license, 'license', platform);
  for (const [label, file] of [['npmCli', npmCli], ['npxCli', npxCli]] as const) {
    const expected = manifest.sha256[label];
    if (typeof expected !== 'string' || !SHA256.test(expected) || sha256File(file) !== expected) {
      throw new AppStoreNodeRuntimeError();
    }
  }
  // macOS signing may re-sign the Mach-O after afterPack generated the
  // manifest, so the official archive digest is the build-time byte authority
  // there. Windows does not mutate node.exe after this manifest is written.
  if (platform === 'win32') {
    const expectedNode = manifest.sha256.node;
    if (typeof expectedNode !== 'string' || !SHA256.test(expectedNode) || sha256File(nodeBin) !== expectedNode) {
      throw new AppStoreNodeRuntimeError();
    }
  }
  return {
    root,
    version: manifest.version,
    nodeBin,
    npmCli,
    npxCli,
    binDir: platform === 'win32' ? root : path.join(root, 'bin'),
  };
}

export function appStoreNodeRuntime(options: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
} = {}): AppStoreNodeRuntime | null {
  const env = options.env ?? process.env;
  const configured = env[APPSTORE_NODE_RUNTIME_ENV];
  if (!configured) return null;
  if (!path.isAbsolute(configured)) throw new AppStoreNodeRuntimeError();
  try {
    const rootStat = fs.lstatSync(configured);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new AppStoreNodeRuntimeError();
  } catch (error) {
    if (error instanceof AppStoreNodeRuntimeError) throw error;
    throw new AppStoreNodeRuntimeError();
  }
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const key = `${configured}\0${platform}\0${arch}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const runtime = readRuntime(path.resolve(configured), platform, arch);
  cache.set(key, runtime);
  return runtime;
}

export function appStoreNodeEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const runtime = appStoreNodeRuntime({ env });
  if (!runtime) return withManagedTools({ ...env });
  const pathKey = process.platform === 'win32'
    ? (Object.hasOwn(env, 'Path') ? 'Path' : 'PATH')
    : 'PATH';
  const currentPath = env[pathKey] || env.PATH || env.Path || '';
  return withManagedTools({
    ...env,
    [pathKey]: [runtime.binDir, currentPath].filter(Boolean).join(path.delimiter),
    ...nodeGypEnvironment(runtime),
    CORTEX_APPSTORE_NODE_VERSION: runtime.version,
  });
}

/**
 * Cortex-managed tools downloaded on demand (Python, FFmpeg) go on PATH once
 * they exist, and are named in CORTEX_APPSTORE_PYTHON / CORTEX_APPSTORE_FFMPEG.
 */
function withManagedTools(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const dataDir = env.CORTEX_DATA_DIR || undefined;
  const python = findManagedPython({ dataDir });
  const ffmpeg = findManagedFfmpeg({ dataDir });
  const uv = findManagedUv({ dataDir });
  if (!python && !ffmpeg && !uv) return env;
  const pathKey = process.platform === 'win32' ? (Object.hasOwn(env, 'Path') ? 'Path' : 'PATH') : 'PATH';
  const dirs = [python?.binDir, ffmpeg?.binDir, uv?.binDir].filter((dir): dir is string => Boolean(dir));
  const currentPath = env[pathKey] || env.PATH || env.Path || '';
  return {
    ...env,
    [pathKey]: [...dirs, currentPath].filter(Boolean).join(path.delimiter),
    ...(python ? { [MANAGED_PYTHON_ENV]: python.pythonBin } : {}),
    ...(ffmpeg ? { [MANAGED_FFMPEG_ENV]: ffmpeg.ffmpeg } : {}),
    ...(uv ? { [MANAGED_UV_ENV]: uv.uv } : {}),
  };
}

/**
 * node-gyp must build native addons against the bundled Node headers, and it
 * only reads them from `npm_config_nodedir`. npm 11 prints "Unknown env config
 * nodedir" for that variable (and for `--nodedir`), and the warning used to bury
 * the real failure. So npm gets a known config instead: `npm_config_node_gyp`
 * points at a tiny shim that sets `npm_config_nodedir` inside the node-gyp
 * process only, then loads npm's own node-gyp. If the shim cannot be written or
 * npm's node-gyp is not where expected, keep the old variable: a warning beats a
 * native build that silently downloads headers.
 */
const NODE_GYP_SHIM = `#!/usr/bin/env node
'use strict';
process.env.npm_config_nodedir = process.env.CORTEX_APPSTORE_NODEDIR;
require(process.env.CORTEX_APPSTORE_NODE_GYP);
`;

function nodeGypEnvironment(runtime: AppStoreNodeRuntime): Record<string, string> {
  const realNodeGyp = path.resolve(path.dirname(runtime.npmCli), '..', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js');
  const shim = ensureNodeGypShim(realNodeGyp);
  if (!shim) return { npm_config_nodedir: runtime.root };
  return {
    npm_config_node_gyp: shim,
    CORTEX_APPSTORE_NODEDIR: runtime.root,
    CORTEX_APPSTORE_NODE_GYP: realNodeGyp,
  };
}

function ensureNodeGypShim(realNodeGyp: string): string | null {
  try {
    if (!fs.statSync(realNodeGyp).isFile()) return null;
    let owner = 'user';
    try { owner = String(os.userInfo().uid >= 0 ? os.userInfo().uid : os.userInfo().username); } catch { /* keep default */ }
    const directory = path.join(os.tmpdir(), `cortex-appstore-node-gyp-${owner}`);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    if (process.platform !== 'win32' && typeof process.getuid === 'function' && stat.uid !== process.getuid()) return null;
    const digest = crypto.createHash('sha256').update(NODE_GYP_SHIM).digest('hex').slice(0, 12);
    const file = path.join(directory, `node-gyp-shim-${digest}.cjs`);
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== NODE_GYP_SHIM) {
      const temporary = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, NODE_GYP_SHIM, { mode: 0o700 });
      fs.renameSync(temporary, file);
    }
    if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return file;
  } catch {
    return null;
  }
}

export function resolveAppStoreRuntimeInvocation(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): AppStoreRuntimeInvocation {
  const runtimeEnv = appStoreNodeEnvironment(env);
  const runtime = appStoreNodeRuntime({ env: runtimeEnv });
  if (!runtime) return { command, args: [...args], env: runtimeEnv };
  const name = path.win32.basename(command).toLowerCase();
  if (/^node(?:\.exe)?$/.test(name)) return { command: runtime.nodeBin, args: [...args], env: runtimeEnv };
  if (/^npm(?:\.cmd)?$/.test(name)) return { command: runtime.nodeBin, args: [runtime.npmCli, ...args], env: runtimeEnv };
  if (/^npx(?:\.cmd)?$/.test(name)) return { command: runtime.nodeBin, args: [runtime.npxCli, ...args], env: runtimeEnv };
  return { command, args: [...args], env: runtimeEnv };
}

export function appStoreNodeBin(env: NodeJS.ProcessEnv = process.env): string | null {
  return appStoreNodeRuntime({ env })?.nodeBin ?? null;
}

/**
 * Shell fragment for `bash -lc` scripts: a login shell rebuilds PATH from
 * /etc/paths and can drop the bundled runtime directory behind (or in front
 * of) a stale system Node. Empty when no bundled runtime is configured.
 */
export function appStoreShellPrelude(env: NodeJS.ProcessEnv = process.env): string {
  const runtime = appStoreNodeRuntime({ env });
  if (!runtime) return '';
  const quoted = `'${runtime.binDir.replace(/'/g, `'\\''`)}'`;
  return `export PATH=${quoted}:"$PATH"\n`;
}

/** The bun binary staged beside the bundled Node (same PATH entry), or null. */
export function appStoreBunBin(env: NodeJS.ProcessEnv = process.env): string | null {
  const runtime = appStoreNodeRuntime({ env });
  if (!runtime) return null;
  const file = path.join(runtime.binDir, process.platform === 'win32' ? 'bun.exe' : 'bun');
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink() ? file : null;
  } catch {
    return null;
  }
}

export function __resetAppStoreNodeRuntimeForTest(): void {
  cache.clear();
}

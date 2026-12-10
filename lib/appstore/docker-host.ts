import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Find a Docker endpoint the `docker` CLI would miss on its own.
 *
 * Docker Desktop keeps its socket at `~/.docker/run/docker.sock`, and
 * `/var/run/docker.sock` is only a convenience symlink that may not exist. The
 * CLI finds the right one through `DOCKER_HOST` or the current `docker context`
 * stored under `~/.docker`. When Cortex runs with a relocated `HOME` (an
 * isolated profile, a sandbox, an E2E home) the CLI looks in the wrong
 * `~/.docker`, falls back to the missing `/var/run/docker.sock` and reports
 * "installed but not running" for an engine that is up. So we also read the
 * context from the real account home and probe the Desktop socket paths.
 *
 * Reads files only (no `docker` process), so it is cheap enough to call before
 * every probe.
 */
export const DEFAULT_DOCKER_SOCKET = '/var/run/docker.sock';

export interface DockerHostDeps {
  env: Record<string, string | undefined>;
  platform: string;
  /** Home directories to consult, most specific first. */
  homes: readonly string[];
  exists: (file: string) => boolean;
  readFile: (file: string) => string | null;
}

function pathApi(platform: string): typeof path.posix | typeof path.win32 {
  return platform === 'win32' ? path.win32 : path.posix;
}

function unixSocketPath(host: string | undefined, platform: string): string | null {
  if (!host?.startsWith('unix://')) return null;
  const socket = host.slice('unix://'.length);
  return pathApi(platform).isAbsolute(socket) ? socket : null;
}

/** The unix socket of the current docker context under `home`, when it is not the default one. */
export function dockerContextSocket(
  home: string,
  readFile: DockerHostDeps['readFile'],
  platform: string = process.platform,
): string | null {
  const platformPath = pathApi(platform);
  const config = readFile(platformPath.join(home, '.docker', 'config.json'));
  if (!config) return null;
  let name: unknown;
  try { name = (JSON.parse(config) as { currentContext?: unknown }).currentContext; } catch { return null; }
  if (typeof name !== 'string' || !name || name === 'default') return null;
  const digest = createHash('sha256').update(name).digest('hex');
  const meta = readFile(platformPath.join(home, '.docker', 'contexts', 'meta', digest, 'meta.json'));
  if (!meta) return null;
  try {
    const host = (JSON.parse(meta) as { Endpoints?: { docker?: { Host?: string } } }).Endpoints?.docker?.Host;
    return unixSocketPath(host, platform);
  } catch { return null; }
}

/**
 * `unix://<socket>` when the CLI's own default endpoint would not work and
 * another live socket exists; otherwise null (leave the environment alone).
 */
export function resolveDockerHostFallback(deps: DockerHostDeps): string | null {
  if (deps.platform === 'win32') return null;
  if (deps.env.DOCKER_HOST) return null;
  if (deps.exists(DEFAULT_DOCKER_SOCKET)) return null;
  const candidates: string[] = [];
  const platformPath = pathApi(deps.platform);
  for (const home of deps.homes) {
    const context = dockerContextSocket(home, deps.readFile, deps.platform);
    if (context) candidates.push(context);
  }
  for (const home of deps.homes) {
    candidates.push(
      platformPath.join(home, '.docker', 'run', 'docker.sock'),
      platformPath.join(home, '.docker', 'desktop', 'docker.sock'),
    );
  }
  const found = candidates.find((candidate) => deps.exists(candidate));
  return found ? `unix://${found}` : null;
}

function realDeps(env: NodeJS.ProcessEnv): DockerHostDeps {
  const homes = new Set<string>();
  if (env.HOME) homes.add(env.HOME);
  try { homes.add(os.userInfo().homedir); } catch { /* no passwd entry */ }
  return {
    env,
    platform: process.platform,
    homes: [...homes],
    exists: (file) => { try { fs.statSync(file); return true; } catch { return false; } },
    readFile: (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } },
  };
}

/**
 * Set `DOCKER_HOST` on `env` (the Cortex server process by default, so every
 * later docker/compose child inherits it) when a fallback endpoint is needed.
 */
export function applyDockerHostFallback(env: NodeJS.ProcessEnv = process.env, deps?: DockerHostDeps): string | null {
  const resolved = deps ?? realDeps(env);
  applyDockerCliPathFallback(env, resolved);
  const host = resolveDockerHostFallback(resolved);
  if (host) env.DOCKER_HOST = host;
  return host;
}

/**
 * Directories where Docker Desktop leaves the `docker` CLI. A Finder-launched
 * app gets launchd's PATH (/usr/bin:/bin:/usr/sbin:/sbin) and a user who never
 * edited their shell profile has none of these on it, so `docker` "is not
 * installed" even though Docker Desktop is. `~/.docker/bin` is where recent
 * Docker Desktop puts it; the app bundle is the fallback that always exists.
 */
export function dockerCliCandidateDirs(deps: Pick<DockerHostDeps, 'env' | 'platform' | 'homes'>): string[] {
  if (deps.platform === 'win32') {
    const roots = [deps.env.ProgramFiles, deps.env.ProgramW6432, 'C:\\Program Files'].filter((v): v is string => Boolean(v));
    return roots.map((root) => path.win32.join(root, 'Docker', 'Docker', 'resources', 'bin'));
  }
  return [
    ...deps.homes.map((home) => path.posix.join(home, '.docker', 'bin')),
    '/Applications/Docker.app/Contents/Resources/bin',
    '/usr/local/bin',
    '/opt/homebrew/bin',
  ];
}

/** Append the first Docker CLI directory to PATH when `docker` is not already reachable. Returns the dir added. */
export function applyDockerCliPathFallback(env: NodeJS.ProcessEnv, deps: DockerHostDeps): string | null {
  const exe = deps.platform === 'win32' ? 'docker.exe' : 'docker';
  const key = deps.platform === 'win32' && Object.hasOwn(env, 'Path') ? 'Path' : 'PATH';
  const sep = deps.platform === 'win32' ? ';' : ':';
  const current = env[key] ?? '';
  const join = pathApi(deps.platform).join;
  const onPath = current.split(sep).filter(Boolean);
  if (onPath.some((dir) => deps.exists(join(dir, exe)))) return null;
  const dir = dockerCliCandidateDirs(deps).find((candidate) => deps.exists(join(candidate, exe)));
  if (!dir) return null;
  env[key] = [current, dir].filter(Boolean).join(sep);
  return dir;
}

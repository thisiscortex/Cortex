import type { NpmInstall } from '../manifest';
import { appPaths } from '../paths';
import { EngineError, type RunCommand } from './types';

/**
 * The npm-pin strategy: install one exact published version into a prefix the
 * app owns.
 *
 * The prefix is deliberately private rather than `npm install -g`. The user's
 * global npm root is theirs, and an uninstall has to reclaim exactly what it
 * installed without guessing what else depends on it — the same reason every
 * product gets its own `appRoot(id)`.
 *
 * `--omit=dev` is not a preference: what is being installed is a runtime, and a
 * package's dev dependencies are not part of it.
 */
export async function npmInstall(
  appId: string,
  npm: NpmInstall,
  env: Record<string, string>,
  run: RunCommand,
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void,
): Promise<void> {
  const prefix = appPaths(appId).current;
  const result = await run(
    'npm',
    ['--prefix', prefix, 'install', '--omit=dev', '--no-audit', '--no-fund', `${npm.package}@${npm.version}`],
    { cwd: prefix, env: { ...env, ...npm.env }, onOutput },
  );
  if (result.code !== 0) {
    throw new EngineError(
      `Installing ${npm.package}@${npm.version} failed: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
      'npm_install_failed',
    );
  }
}

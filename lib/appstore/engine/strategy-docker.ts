import type { ComposeInstall } from '../manifest';
import { resolveInside } from '../fs';
import { appPaths } from '../paths';
import { EngineError, type RunCommand } from './types';

/**
 * The docker-compose strategy.
 *
 * The compose project is named `cortexapp-<id>`, and the prefix is not
 * decoration. Left to compose the project takes the name of the directory it
 * runs from — `current` for every product installed this way. Naming it after
 * the app alone fixes that and introduces a worse collision: a product's LEGACY
 * installer ran compose from a directory named after the product, so its
 * project is already called `openbot`, and `down -v` on that name destroys the
 * stack the user is still running. This was not hypothetical — it happened once
 * on a developer machine and took the running supervisor and every bot volume
 * with it.
 *
 * Secrets reach the stack through the compose process's ENVIRONMENT, not
 * through a file written next to the checkout. Compose already substitutes
 * `${VAR}` from its own environment, so this costs nothing and keeps generated
 * tokens out of the install directory entirely — they live only in the
 * Cortex-owned settings file, which is 0600 and outside `current/`.
 */

/** Namespaced so it can never equal a legacy installer's project name. */
export function composeProjectName(appId: string): string {
  return `cortexapp-${appId}`;
}

export function composeFilePath(appId: string, compose: ComposeInstall): string {
  return resolveInside(appPaths(appId).current, compose.file);
}

/** Profiles whose settings key holds a non-empty value. */
export function activeProfiles(
  compose: ComposeInstall,
  settings: Record<string, unknown>,
): string[] {
  return Object.entries(compose.profiles)
    .filter(([, key]) => {
      const value = settings[key];
      return value !== undefined && value !== null && String(value).trim() !== '';
    })
    .map(([name]) => name)
    .sort();
}

function profileArgs(names: readonly string[]): string[] {
  return names.flatMap((name) => ['--profile', name]);
}

export async function composeUp(
  appId: string,
  compose: ComposeInstall,
  env: Record<string, string>,
  run: RunCommand,
  profiles: readonly string[] = [],
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void,
): Promise<void> {
  if (Object.keys(compose.images).length > 0) {
    // Refusing loudly beats skipping a security control quietly. Digest-pinned
    // pulls arrive with the first product that needs them (Postiz, P4); until
    // then a manifest declaring digests would get no verification at all, and
    // an unenforced pin is worse than an absent one because it reads as safe.
    throw new EngineError(
      'Digest-pinned compose images are not supported yet.',
      'strategy_digest_pinning_unimplemented',
    );
  }

  const file = composeFilePath(appId, compose);
  // `--project-directory` pins where relative paths in the compose file
  // resolve. Without it they resolve beside the compose FILE, so a package that
  // keeps its compose in `deploy/` would look for its build context there too.
  const result = await run(
    'docker',
    ['compose', '-p', composeProjectName(appId), ...profileArgs(profiles), '--project-directory', appPaths(appId).current, '-f', file, 'up', '-d', '--build'],
    { cwd: appPaths(appId).current, env, onOutput },
  );
  if (result.code !== 0) {
    throw new EngineError(
      `The container stack failed to start: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
      'compose_up_failed',
    );
  }
}

export async function composeDown(
  appId: string,
  compose: ComposeInstall,
  env: Record<string, string>,
  run: RunCommand,
  onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void,
): Promise<void> {
  const file = composeFilePath(appId, compose);
  // EVERY declared profile, not just the active ones: a service started while
  // its profile was on must still be removed after the setting is cleared.
  const every = Object.keys(compose.profiles).sort();
  // `-v` removes the stack's volumes: an uninstall that leaves them behind is
  // not an uninstall, and a later reinstall would silently inherit old state.
  const result = await run(
    'docker',
    ['compose', '-p', composeProjectName(appId), ...profileArgs(every), '--project-directory', appPaths(appId).current, '-f', file, 'down', '-v', '--remove-orphans'],
    { cwd: appPaths(appId).current, env, onOutput },
  );
  if (result.code !== 0) {
    throw new EngineError(
      `The container stack failed to stop: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
      'compose_down_failed',
    );
  }
}

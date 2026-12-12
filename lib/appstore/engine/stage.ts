import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { CORTEX_APP_MANIFEST_FILENAME } from '../manifest';
import { appPaths } from '../paths';
import { EngineError } from './types';
import { removeInstallTree, removeInstallTreeAsync } from './removal';

/**
 * Copy the app package into `current/`.
 *
 * The manifest's `sources[]` fetch EXTRA pinned checkouts — OpenBot's upstream,
 * which it builds images from. The app's own package is a different thing: it
 * is what the registry resolved and verified, and it carries the compose file,
 * the tenant templates, the MCP server and the adapter. Without this step the
 * strategy would have nothing to point at.
 *
 * `current/` is replaced wholesale on every install, which is exactly why
 * `data/` and `settings.json` live outside it.
 */

const SKIP = new Set(['.git', '.DS_Store']);

function allowedDependencyRoots(expectedInstalledPaths: readonly string[]): Set<string> {
  const roots = new Set<string>();
  for (const expected of expectedInstalledPaths) {
    const parts = expected.split('/');
    const nodeModulesIndex = parts.indexOf('node_modules');
    // Root development dependencies remain excluded even if a manifest tries
    // to name them. A self-contained bundled runtime must place dependencies
    // below an explicit product directory such as runtime/node_modules/.
    if (nodeModulesIndex > 0) roots.add(parts.slice(0, nodeModulesIndex + 1).join('/'));
  }
  return roots;
}

function copyTree(
  from: string,
  to: string,
  dependencyRoots: ReadonlySet<string>,
  relative = '',
  insideAllowedDependencies = false,
): number {
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  let files = 0;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const entryRelative = relative ? `${relative}/${entry.name}` : entry.name;
    const entersAllowedDependencies = entry.name === 'node_modules'
      && dependencyRoots.has(entryRelative);
    if (entry.name === 'node_modules' && !insideAllowedDependencies && !entersAllowedDependencies) continue;
    const source = path.join(from, entry.name);
    const destination = path.join(to, entry.name);
    if (entry.isDirectory()) {
      files += copyTree(
        source,
        destination,
        dependencyRoots,
        entryRelative,
        insideAllowedDependencies || entersAllowedDependencies,
      );
    } else if (entry.isFile()) {
      fs.copyFileSync(source, destination);
      files += 1;
    }
    // Symlinks are skipped rather than followed: a package that needs one is a
    // package doing something this layer should not be guessing about.
  }
  return files;
}

/** Stage a package into an explicitly selected install tree. */
export function stageAppPackageAt(
  appId: string,
  packageDir: string,
  destination: string,
  expectedInstalledPaths: readonly string[] = [],
): void {
  const manifestFile = path.join(packageDir, CORTEX_APP_MANIFEST_FILENAME);
  if (!fs.existsSync(manifestFile)) {
    throw new EngineError(
      `The app package at ${packageDir} has no ${CORTEX_APP_MANIFEST_FILENAME}.`,
      'package_not_an_app',
    );
  }

  const current = destination;
  // Replace, do not merge: a file deleted upstream must disappear here too, or
  // an install slowly becomes a union of every version it has ever been.
  removeInstallTree(current);
  const files = copyTree(packageDir, current, allowedDependencyRoots(expectedInstalledPaths));
  if (files === 0) {
    throw new EngineError(`The app package at ${packageDir} is empty.`, 'package_empty');
  }
}

/** Keep the old tree available while a replacement is qualified. */
export function beginAppPackageReplacement(appId: string, backupPath?: string | null): string | null {
  const paths = appPaths(appId);
  if (!fs.existsSync(paths.current)) return null;
  const backup = backupPath ?? path.join(paths.root, `.previous-${process.pid}-${crypto.randomUUID()}`);
  fs.renameSync(paths.current, backup);
  return backup;
}

/** Restore the previous tree after a failed replacement. */
export async function restoreAppPackageReplacement(appId: string, backup: string | null): Promise<void> {
  const paths = appPaths(appId);
  await removeInstallTreeAsync(paths.current);
  if (backup && fs.existsSync(backup)) fs.renameSync(backup, paths.current);
}

/** Remove the retained old tree after the replacement is committed. */
export async function commitAppPackageReplacement(backup: string | null): Promise<void> {
  if (backup) await removeInstallTreeAsync(backup);
}

/** Preserve the historical helper's destination for callers outside the engine. */
export function stageAppPackage(
  appId: string,
  packageDir: string,
  expectedInstalledPaths: readonly string[] = [],
): void {
  stageAppPackageAt(appId, packageDir, appPaths(appId).current, expectedInstalledPaths);
}

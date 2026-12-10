import fs from 'fs';
import path from 'path';
import {
  CORTEX_APP_MANIFEST_FILENAME,
  readCortexAppManifest,
  type CortexAppManifest,
} from './manifest';
import { assertSafeAppId } from './fs';
import { appPaths } from './paths';
import { readAppInstallState } from './state';
import {
  AppStoreRegistryError,
  resolveRegistryPackage,
} from './registry';

/**
 * Where an app package comes from.
 *
 * Production packages resolve through the signed registry. A LOCAL CHECKOUT
 * named by an environment variable remains the development path that avoids
 * publishing a tag for every change.
 *
 *   CORTEX_APP_SOURCE_OPENBOT=/Users/me/src/cortex-app-openbot
 *
 * `trust` is recorded rather than assumed. A package
 * resolved from a developer's disk must never be able to pass as one that came
 * through signature verification — otherwise the pinning and signing this whole
 * plan is built on can be turned off with an environment variable.
 */

export type PackageTrust = 'local-checkout' | 'registry';

export interface ResolvedAppPackage {
  id: string;
  packageDir: string;
  manifest: CortexAppManifest;
  trust: PackageTrust;
  archiveSha256?: string;
  repository?: string;
}

/** Local checkout overrides are off unless this is set. */
export function isEngineEnabled(): boolean {
  return process.env.CORTEX_APPSTORE_ENGINE === '1';
}

export function localSourceEnvName(appId: string): string {
  return `CORTEX_APP_SOURCE_${assertSafeAppId(appId).replace(/-/g, '_').toUpperCase()}`;
}

export class PackageSourceError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'PackageSourceError';
  }
}

/**
 * Whether the manifest-driven engine handles this product, and with what.
 *
 * A LOCAL CHECKOUT is gated, because that is the development flow: an app's
 * repository does not exist on GitHub until somebody pushes it, and nobody
 * should push a tag to try a one-line change. Off by default, so a stray
 * environment variable cannot redirect a real install.
 *
 * A configured-but-broken source is surfaced, never silently ignored. Falling
 * through would mean a developer who mistyped a path quietly gets the shipped
 * product installed instead, and no idea why their changes did nothing.
 */
export function enginePackageFor(appId: string):
  | { handled: false }
  | { handled: true; app: ResolvedAppPackage }
  | { handled: true; error: PackageSourceError } {
  try {
    assertSafeAppId(appId);
  } catch {
    return { handled: false };
  }
  const configured = isEngineEnabled() && Boolean(process.env[localSourceEnvName(appId)]);
  const installed = readAppInstallState(appId).status === 'installed'
    && fs.existsSync(path.join(appPaths(appId).current, CORTEX_APP_MANIFEST_FILENAME));
  if (!configured && !installed) return { handled: false };
  try {
    return { handled: true, app: resolveAppPackage(appId) };
  } catch (error) {
    if (error instanceof PackageSourceError) return { handled: true, error };
    throw error;
  }
}

export function resolveAppPackage(appId: string): ResolvedAppPackage {
  assertSafeAppId(appId);
  const configured = isEngineEnabled() ? process.env[localSourceEnvName(appId)] : undefined;
  if (!configured) {
    // Runtime discovery is deliberately disk-only. A process that is starting
    // an MCP server or reopening an installed app must not depend on the
    // registry network; the verified package copied into current/ is the
    // runtime source of truth until the next explicit install/update.
    const installed = appPaths(appId).current;
    if (
      readAppInstallState(appId).status === 'installed'
      && fs.existsSync(path.join(installed, CORTEX_APP_MANIFEST_FILENAME))
    ) {
      const state = readAppInstallState(appId);
      return readPackageAt(appId, installed, state.packageTrust ?? 'registry', {
        archiveSha256: state.packageArchiveSha256 ?? undefined,
        repository: state.packageRepository ?? undefined,
      });
    }
    throw new PackageSourceError(
      `No installed package or local checkout is available for "${appId}". Install it from the App Store, or set ${localSourceEnvName(appId)} to test a local checkout.`,
      'package_source_unconfigured',
    );
  }
  if (!path.isAbsolute(configured)) {
    throw new PackageSourceError(
      `${localSourceEnvName(appId)} must be an absolute path.`,
      'package_source_not_absolute',
    );
  }
  if (!fs.existsSync(configured) || !fs.statSync(configured).isDirectory()) {
    throw new PackageSourceError(
      `${localSourceEnvName(appId)} points at ${configured}, which is not a directory.`,
      'package_source_missing',
    );
  }

  return readPackageAt(appId, configured, 'local-checkout');
}

/**
 * Resolve what an explicit install/update should consume.
 *
 * Priority is intentional: a gated local checkout is the developer override;
 * the signed registry is the sole production source. Integrity/signature and
 * availability failures never fall through to local content.
 */
/**
 * `force` bypasses the release-track freshness window.
 *
 * A first install is happy with a cached answer; an explicit "update" click is
 * not — resolving from cache there would reinstall the version the person is
 * trying to move off, and report success for doing nothing.
 */
export async function resolveInstallPackage(
  appId: string,
  options: { force?: boolean } = {},
): Promise<ResolvedAppPackage> {
  assertSafeAppId(appId);
  const configured = isEngineEnabled() ? process.env[localSourceEnvName(appId)] : undefined;
  if (configured) return resolveAppPackage(appId);

  try {
    const resolved = await resolveRegistryPackage(appId, { force: options.force });
    return {
      id: appId,
      packageDir: resolved.packageDir,
      manifest: resolved.manifest,
      trust: 'registry',
      archiveSha256: resolved.archiveSha256,
      repository: resolved.repository,
    };
  } catch (error) {
    if (error instanceof AppStoreRegistryError) {
      throw new PackageSourceError(error.message, error.code);
    }
    throw error;
  }
}

function readPackageAt(
  appId: string,
  packageDir: string,
  trust: PackageTrust,
  provenance: Pick<ResolvedAppPackage, 'archiveSha256' | 'repository'> = {},
): ResolvedAppPackage {
  const manifest = readCortexAppManifest(path.join(packageDir, CORTEX_APP_MANIFEST_FILENAME));
  if (!manifest) {
    throw new PackageSourceError(
      `${packageDir} has no ${CORTEX_APP_MANIFEST_FILENAME}.`,
      'package_not_an_app',
    );
  }
  // The directory is named by the id being installed; a manifest claiming to be
  // a different app would install one product under another's identity.
  if (manifest.id !== appId) {
    throw new PackageSourceError(
      `${packageDir} declares the app "${manifest.id}", not "${appId}".`,
      'package_id_mismatch',
    );
  }
  return { id: appId, packageDir, manifest, trust, ...provenance };
}

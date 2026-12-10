import type { InstallStrategyName } from './manifest';
import { appPaths } from './paths';
import { atomicWriteJson, readJsonFile } from './fs';

/**
 * One install-state shape for every product.
 *
 * Today each installer invents its own (`install-state.json` for Dopamine,
 * GitNexus and Crucix; `active.json` + receipts for CapForge; an in-memory
 * store for OpenBot). The engine cannot report status generically until they
 * agree, so this is the agreement.
 *
 * `receiptPaths` is what makes uninstall verifiable: the engine removes what it
 * recorded creating, rather than guessing from the manifest what it probably
 * created.
 */

export type AppInstallStatus =
  | 'absent'
  | 'installing'
  | 'installed'
  | 'uninstalling'
  | 'error';

export interface AppInstallError {
  code: string;
  message: string;
}

export interface AppInstallState {
  schemaVersion: 1;
  id: string;
  status: AppInstallStatus;
  /** Manifest version currently installed; null until an install completes. */
  version: string | null;
  /** sha256 of the manifest bytes this install came from — the upgrade trigger. */
  manifestSha256: string | null;
  /** Verified origin of the package copied into current/. */
  packageTrust: 'local-checkout' | 'registry' | null;
  /** Signed registry archive digest, when packageTrust is registry. */
  packageArchiveSha256: string | null;
  /** Source repository recorded in the signed registry, when available. */
  packageRepository: string | null;
  strategy: InstallStrategyName | null;
  installedAt: string | null;
  updatedAt: string;
  lastError: AppInstallError | null;
  /** Absolute paths this install created, for uninstall to reclaim. */
  receiptPaths: string[];
  /**
   * Service id → the port it was given. Recorded because the window, the MCP
   * server and the Store card all need to know where the app actually landed,
   * and the range in the manifest only says where the engine was allowed to
   * look.
   */
  ports: Record<string, number>;
}

const STATUSES: readonly AppInstallStatus[] = [
  'absent',
  'installing',
  'installed',
  'uninstalling',
  'error',
];

export function absentAppInstallState(id: string): AppInstallState {
  return {
    schemaVersion: 1,
    id,
    status: 'absent',
    version: null,
    manifestSha256: null,
    packageTrust: null,
    packageArchiveSha256: null,
    packageRepository: null,
    strategy: null,
    installedAt: null,
    updatedAt: new Date(0).toISOString(),
    lastError: null,
    receiptPaths: [],
    ports: {},
  };
}

/**
 * Read the recorded state. A missing OR unreadable file reads as absent: a
 * corrupt state file must not brick the Store card, and "absent" is the one
 * status from which every recovery path (install, repair) is available.
 */
export function readAppInstallState(id: string): AppInstallState {
  const stored = readJsonFile<Partial<AppInstallState>>(appPaths(id).stateFile);
  if (!stored || stored.schemaVersion !== 1 || stored.id !== id) return absentAppInstallState(id);
  const storedPackageTrust = (stored as { packageTrust?: unknown }).packageTrust;
  const status = typeof stored.status === 'string' && STATUSES.includes(stored.status as AppInstallStatus)
    ? stored.status as AppInstallStatus
    : 'error';
  return {
    ...absentAppInstallState(id),
    status,
    version: typeof stored.version === 'string' ? stored.version : null,
    manifestSha256: typeof stored.manifestSha256 === 'string' ? stored.manifestSha256 : null,
    // Pre-migration bundled installs already have an immutable copy under
    // current/. Keep them runnable, but normalize their retired provenance so
    // no newly written state can claim a bundled source.
    packageTrust: storedPackageTrust === 'local-checkout'
      ? 'local-checkout'
      : storedPackageTrust === 'registry' || storedPackageTrust === 'bundled'
        ? 'registry'
        : null,
    packageArchiveSha256: typeof stored.packageArchiveSha256 === 'string' ? stored.packageArchiveSha256 : null,
    packageRepository: typeof stored.packageRepository === 'string' ? stored.packageRepository : null,
    strategy: typeof stored.strategy === 'string' ? stored.strategy as InstallStrategyName : null,
    installedAt: typeof stored.installedAt === 'string' ? stored.installedAt : null,
    updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : new Date(0).toISOString(),
    lastError: stored.lastError && typeof stored.lastError === 'object'
      && typeof (stored.lastError as AppInstallError).code === 'string'
      && typeof (stored.lastError as AppInstallError).message === 'string'
      ? { code: (stored.lastError as AppInstallError).code, message: (stored.lastError as AppInstallError).message }
      : null,
    receiptPaths: Array.isArray(stored.receiptPaths)
      ? stored.receiptPaths.filter((entry): entry is string => typeof entry === 'string')
      : [],
    ports: stored.ports && typeof stored.ports === 'object' && !Array.isArray(stored.ports)
      ? Object.fromEntries(
        Object.entries(stored.ports as Record<string, unknown>)
          .filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
      )
      : {},
  };
}

/** Merge a patch into the recorded state and persist it atomically. */
export function writeAppInstallState(
  id: string,
  patch: Partial<Omit<AppInstallState, 'schemaVersion' | 'id' | 'updatedAt'>>,
): AppInstallState {
  const next: AppInstallState = {
    ...readAppInstallState(id),
    ...patch,
    schemaVersion: 1,
    id,
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(appPaths(id).stateFile, next);
  return next;
}

/** True when the recorded manifest differs from the one on offer. */
export function needsUpgrade(state: AppInstallState, manifestSha256: string): boolean {
  return state.status === 'installed' && state.manifestSha256 !== manifestSha256;
}

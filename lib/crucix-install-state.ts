/**
 * Disk-only install evidence. Keep this module's imports light: the App Store
 * projection loads it with a synchronous require(), and anything that reaches
 * `ws` or `tar` becomes an async module in the Turbopack build, where require()
 * returns a Promise and every installed app reads as not installed.
 */
import fs from 'fs';
import { CRUCIX_INSTALL_STATE_FILE, CRUCIX_REPO_DIR } from './paths';

/** calesthio/Crucix@master, 2026-05-20 ("Merge pull request #99 …"). */
export const CRUCIX_REVISION = '3db7068817e0c815df353fa0f19657c85142789d';

export interface CrucixInstallRecord {
  version: 1;
  /** The commit actually checked out, so a stale pin is detectable. */
  revision: string | null;
  installedAt: string | null;
  updatedAt: string | null;
  /** `node -v` of the runtime the supervisor will use. */
  nodeVersion: string | null;
  dependenciesInstalled: boolean;
  lastError: string | null;
}

function defaultRecord(): CrucixInstallRecord {
  return {
    version: 1,
    revision: null,
    installedAt: null,
    updatedAt: null,
    nodeVersion: null,
    dependenciesInstalled: false,
    lastError: null,
  };
}

export function getCrucixInstallRecord(): CrucixInstallRecord {
  try {
    const parsed = JSON.parse(fs.readFileSync(CRUCIX_INSTALL_STATE_FILE, 'utf8')) as Partial<CrucixInstallRecord>;
    return { ...defaultRecord(), ...parsed, version: 1 };
  } catch {
    return defaultRecord();
  }
}

/**
 * True only when the checkout, its dependencies, and a matching install record
 * all exist. Everything downstream (the supervisor, the SSE bridge, dispatch)
 * gates on this, so a partial install can never start dispatching turns.
 */
export function crucixInstalled(): boolean {
  const record = getCrucixInstallRecord();
  if (!record.dependenciesInstalled || record.revision !== CRUCIX_REVISION) return false;
  try {
    return fs.existsSync(crucixServerEntry()) && fs.existsSync(`${CRUCIX_REPO_DIR}/node_modules`);
  } catch {
    return false;
  }
}

/** Absolute path to upstream's server entry point. */
export function crucixServerEntry(): string {
  return `${CRUCIX_REPO_DIR}/server.mjs`;
}

import path from 'path';
import { CORTEX_DATA_DIR } from '../paths';
import { assertSafeAppId, resolveInside } from './fs';

/**
 * Every App Store product lives at a location DERIVED from its id.
 *
 * This replaces the per-product constants in `lib/paths.ts` (86 of them at the
 * time of writing). The derivation is the point: uninstall becomes "remove
 * appRoot(id)", and adding a product stops requiring a paths.ts edit.
 *
 * Layout under `apps/<id>/`:
 *   current/   the installed product — replaced wholesale on upgrade
 *   data/      user data — survives upgrade and reinstall
 *   runtime/   pids, sockets, ports; disposable, safe to wipe on boot
 *   logs/      install and runtime logs
 *   install-state.json, cortex-app.json
 *
 * `data/` sitting OUTSIDE `current/` is what makes replacing `current/` on
 * upgrade a safe operation rather than a data-loss event.
 */

/**
 * Deliberately NOT `apps/`, which the legacy installers already own: GitNexus,
 * CapForge, Comp CRM and cua-driver all live at `apps/<product>` today. An
 * engine that derived the same path would stage over a live install — and
 * `stageAppPackage` replaces `current/` wholesale, so merely INSTALLING would
 * have deleted a running product before the uninstall path ever got a chance.
 *
 * This is the second time a namespace derived from the product id collided with
 * a legacy installer that derived from the same id; the first took out a compose
 * project. The rule that falls out: anything the old world named after a
 * product, the new world must name after itself.
 */
export const APPS_ROOT = process.env.CORTEX_APPS_ROOT
  || path.join(CORTEX_DATA_DIR, 'appstore');

export interface AppPaths {
  id: string;
  root: string;
  current: string;
  data: string;
  runtime: string;
  logs: string;
  stateFile: string;
  /** Durable install transaction journal used to recover interrupted replacement. */
  transactionFile: string;
  manifestFile: string;
  /**
   * App settings, owned by Cortex. Deliberately OUTSIDE data/: the app writes
   * freely inside data/, so settings kept there could be rewritten without
   * passing the host bridge's permission check.
   */
  settingsFile: string;
  /** Host-bridge endpoint. Under runtime/ so a stale socket is cleaned with it. */
  hostSocket: string;
}

export function appRoot(id: string): string {
  return path.join(APPS_ROOT, assertSafeAppId(id));
}

export function appPaths(id: string): AppPaths {
  const root = appRoot(id);
  return {
    id,
    root,
    current: path.join(root, 'current'),
    data: path.join(root, 'data'),
    runtime: path.join(root, 'runtime'),
    logs: path.join(root, 'logs'),
    stateFile: path.join(root, 'install-state.json'),
    transactionFile: path.join(root, 'install-transaction.json'),
    manifestFile: path.join(root, 'cortex-app.json'),
    settingsFile: path.join(root, 'settings.json'),
    hostSocket: path.join(root, 'runtime', 'host.sock'),
  };
}

/**
 * Resolve a manifest-declared relative path inside the installed product.
 * Manifest paths are already validated as relative, but they are third-party
 * input reaching the filesystem, so they are re-checked at the boundary.
 */
export function resolveAppPath(id: string, ...parts: string[]): string {
  return resolveInside(appPaths(id).current, ...parts);
}

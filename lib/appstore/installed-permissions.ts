import fs from 'fs';
import path from 'path';
import { APPS_ROOT } from './paths';
import { readCortexAppManifest, type AppPermission } from './manifest';
import { readAppInstallState } from './state';

/**
 * Whether any installed app's manifest holds `permission`. Read on demand from
 * the installed manifests, so an install or uninstall is reflected at once.
 */
export function anyInstalledAppHolds(permission: AppPermission): boolean {
  let appIds: string[];
  try {
    appIds = fs.readdirSync(APPS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return false;
  }
  return appIds.some((appId) => {
    try {
      if (readAppInstallState(appId).status !== 'installed') return false;
      const manifest = readCortexAppManifest(path.join(APPS_ROOT, appId, 'current', 'cortex-app.json'));
      return !!manifest?.permissions.includes(permission);
    } catch {
      return false;
    }
  });
}

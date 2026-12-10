import os from 'node:os';
import path from 'node:path';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';

function electronAppDataDirectory(): string {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

function electronUserDataName(): string {
  return process.env.CORTEX_ELECTRON_DEV_INSTANCE === '1'
    ? `${ACTIVE_PRODUCT_PROFILE.electronUserDataName} Development`
    : ACTIVE_PRODUCT_PROFILE.electronUserDataName;
}

/** Must match `path.join(app.getPath('userData'), 'installed-apps')` in Electron. */
export const INSTALLED_APPS_ROOT = process.env.CORTEX_INSTALLED_APPS_DIR
  || path.join(electronAppDataDirectory(), electronUserDataName(), 'installed-apps');

export const INSTALLED_APPS_INDEX_FILE = path.join(INSTALLED_APPS_ROOT, 'index.json');
export const INSTALLED_APPS_PROJECTS_FILE = path.join(INSTALLED_APPS_ROOT, 'projects.json');
export const INSTALLED_APPS_SNAPSHOTS_DIR = path.join(INSTALLED_APPS_ROOT, 'snapshots');
export const INSTALLED_APPS_AUDIT_DIR = path.join(INSTALLED_APPS_ROOT, 'audit');
export const INSTALLED_APPS_NATIVE_WORKSPACES_DIR = path.join(INSTALLED_APPS_ROOT, 'native-workspaces');
export const INSTALLED_APPS_NATIVE_TRUST_DIR = path.join(INSTALLED_APPS_ROOT, 'native-trust');
export const INSTALLED_APPS_NATIVE_INSTALLS_DIR = path.join(INSTALLED_APPS_ROOT, 'native-installs');

export function installedAppSnapshotDirectory(hash: string): string {
  return path.join(INSTALLED_APPS_SNAPSHOTS_DIR, hash);
}

export function installedAppAuditFile(id: string): string {
  return path.join(INSTALLED_APPS_AUDIT_DIR, `${id}.ndjson`);
}

export function installedAppNativeWorkspaceRoot(id: string): string {
  return path.join(INSTALLED_APPS_NATIVE_WORKSPACES_DIR, id);
}

export function installedAppNativeTrustFile(id: string): string {
  return path.join(INSTALLED_APPS_NATIVE_TRUST_DIR, `${id}.json`);
}

export function installedAppNativeInstallReceiptFile(id: string): string {
  return path.join(INSTALLED_APPS_NATIVE_INSTALLS_DIR, `${id}.json`);
}

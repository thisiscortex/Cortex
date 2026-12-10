import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { InstalledAppError } from './errors';
import { INSTALLED_APPS_INDEX_FILE, INSTALLED_APPS_ROOT, INSTALLED_APPS_SNAPSHOTS_DIR, installedAppSnapshotDirectory } from './paths';
import { parseInstalledAppsIndex, parseInstalledAppRecord } from './schema';
import type { InstalledAppRecord, InstalledAppsIndex } from './types';

const EMPTY_INDEX: InstalledAppsIndex = { version: 1, apps: [] };

function ensureRoot(): void {
  fs.mkdirSync(INSTALLED_APPS_ROOT, { recursive: true, mode: 0o700 });
  fs.mkdirSync(INSTALLED_APPS_SNAPSHOTS_DIR, { recursive: true, mode: 0o700 });
}

export function readInstalledAppsIndex(): InstalledAppsIndex {
  try {
    return parseInstalledAppsIndex(JSON.parse(fs.readFileSync(INSTALLED_APPS_INDEX_FILE, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY_INDEX;
    if (error instanceof InstalledAppError) throw error;
    throw new InstalledAppError('Installed apps state could not be read.', 'installed_app_state_unreadable', 500);
  }
}

export function listInstalledApps(): InstalledAppRecord[] {
  return readInstalledAppsIndex().apps.sort((a, b) => a.title.localeCompare(b.title));
}

export function readInstalledApp(id: string): InstalledAppRecord | null {
  return readInstalledAppsIndex().apps.find((app) => app.id === id) ?? null;
}

function writeIndex(index: InstalledAppsIndex): void {
  ensureRoot();
  const checked = parseInstalledAppsIndex(index);
  const temporary = path.join(INSTALLED_APPS_ROOT, `.index-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(checked, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, INSTALLED_APPS_INDEX_FILE);
  try { fs.chmodSync(INSTALLED_APPS_INDEX_FILE, 0o600); } catch { /* Windows. */ }
}

export function saveInstalledApp(record: InstalledAppRecord): InstalledAppRecord {
  const checked = parseInstalledAppRecord(record);
  const index = readInstalledAppsIndex();
  const existing = index.apps.findIndex((app) => app.id === checked.id);
  if (existing === -1) index.apps.push(checked);
  else index.apps[existing] = checked;
  writeIndex(index);
  return checked;
}

export function removeInstalledApp(id: string): InstalledAppRecord | null {
  const index = readInstalledAppsIndex();
  const removed = index.apps.find((app) => app.id === id) ?? null;
  if (!removed) return null;
  const apps = index.apps.filter((app) => app.id !== id);
  writeIndex({ version: 1, apps });
  if (!apps.some((app) => app.snapshotHash === removed.snapshotHash)) {
    fs.rmSync(installedAppSnapshotDirectory(removed.snapshotHash), { recursive: true, force: true });
  }
  return removed;
}

export function pruneInstalledAppSnapshot(hash: string): void {
  if (!/^[a-f0-9]{64}$/.test(hash)) return;
  if (readInstalledAppsIndex().apps.some((app) => app.snapshotHash === hash)) return;
  fs.rmSync(installedAppSnapshotDirectory(hash), { recursive: true, force: true });
}

export function writeInstalledAppsIndexForTest(index: InstalledAppsIndex): void {
  writeIndex(index);
}

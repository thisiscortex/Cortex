import fs from 'node:fs';
import path from 'node:path';
import { CALL_ASSISTANT_RUN_DIR, usableBlackHoleUsageGuardPath } from '../call-assistant/install-state';
import { CALLBOT_DATA_DIR, installedCallbotApp } from '../callbot-config';
import { cortexDevelopWorkspaceIfReady } from '../cortex-develop-source';
import {
  BUILDER_DIR,
  CHROME_DEVTOOLS_MCP_ROOT,
  COMP_CRM_ROOT,
  CRUCIX_DIR,
  DOPAMINE_ADDON_ROOT,
  OPENBOT_DIR,
  OPENMONTAGE_DIR,
  POSTIZ_DIR,
  SKOOL_SOCIAL_DIR,
} from '../paths';
import { appFolderSizeSnapshot, type AppFolderSizeReadMode, type AppFolderSizeSnapshot } from './app-size';

/**
 * Where each pre-manifest product keeps its install on disk, for the Store's
 * size line. These products have no appstore/<id>/install-state.json, so the
 * receipt-bound size path never measured them and their cards showed "—".
 *
 * Each list is every folder the product's own installer writes. A product may
 * span several (CallBot: the .app plus its data; Call Assistant: the BlackHole
 * drivers plus its guard), so the size is their sum.
 */
const HAL_PLUGINS = '/Library/Audio/Plug-Ins/HAL';

const LEGACY_ROOTS: Record<string, () => Array<string | null | undefined>> = {
  'dopamine-hyperliquid': () => [DOPAMINE_ADDON_ROOT],
  crucix: () => [CRUCIX_DIR],
  'cortex-builder': () => [cortexDevelopWorkspaceIfReady(), BUILDER_DIR],
  postiz: () => [POSTIZ_DIR],
  openbot: () => [OPENBOT_DIR],
  'comp-crm': () => [COMP_CRM_ROOT],
  'chrome-devtools-mcp': () => [CHROME_DEVTOOLS_MCP_ROOT],
  'skool-social': () => [SKOOL_SOCIAL_DIR],
  openmontage: () => [OPENMONTAGE_DIR],
  callbot: () => [installedCallbotApp()?.path, CALLBOT_DATA_DIR],
  'call-assistant': () => {
    const guard = usableBlackHoleUsageGuardPath();
    return [
      CALL_ASSISTANT_RUN_DIR,
      guard ? path.dirname(guard) : null,
      ...(process.platform === 'darwin'
        ? [path.join(HAL_PLUGINS, 'BlackHole2ch.driver'), path.join(HAL_PLUGINS, 'BlackHole16ch.driver')]
        : []),
    ];
  },
};

export function isLegacySizeProduct(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(LEGACY_ROOTS, id);
}

/** Existing, non-symlink directories for a legacy product (deduplicated). */
export function legacyInstallRoots(id: string): string[] {
  const resolve = LEGACY_ROOTS[id];
  if (!resolve) return [];
  let candidates: Array<string | null | undefined>;
  try { candidates = resolve(); } catch { return []; }
  const roots: string[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const absolute = path.resolve(candidate);
    if (roots.includes(absolute)) continue;
    try {
      const stats = fs.lstatSync(absolute);
      if (stats.isDirectory() && !stats.isSymbolicLink()) roots.push(absolute);
    } catch { /* not installed at this location */ }
  }
  return roots;
}

/**
 * Legacy installs have no receipt revision to bind the size cache to, so the
 * folder's own mtime stands in for it, plus the UTC day: a total is reused at
 * most until the next day, then re-measured in the background.
 */
function rootStamp(root: string, now: Date): string {
  let mtime = 0;
  try { mtime = Math.trunc(fs.statSync(root).mtimeMs); } catch { /* measured below anyway */ }
  return `legacy:${now.toISOString().slice(0, 10)}:${mtime}`;
}

/**
 * Size of a legacy product's install, or null when the id is not a legacy
 * product. A product whose folders are all absent (a flag-only install, or an
 * external runtime such as Docker images) reports 0 bytes rather than "—".
 */
export async function legacyInstallSizeSnapshot(
  id: string,
  options: { mode?: AppFolderSizeReadMode; cacheFile?: string; now?: Date } = {},
): Promise<AppFolderSizeSnapshot | null> {
  if (!isLegacySizeProduct(id)) return null;
  const roots = legacyInstallRoots(id);
  if (roots.length === 0) return { sizeBytes: 0, refreshing: false };
  const now = options.now ?? new Date();
  const parts = await Promise.all(roots.map((root, index) => appFolderSizeSnapshot(
    `${id}-legacy-${index}`,
    root,
    rootStamp(root, now),
    { mode: options.mode, cacheFile: options.cacheFile },
  )));
  const refreshing = parts.some((part) => part.refreshing);
  if (parts.some((part) => part.sizeBytes === null)) return { sizeBytes: null, refreshing };
  return { sizeBytes: parts.reduce((total, part) => total + (part.sizeBytes ?? 0), 0), refreshing };
}

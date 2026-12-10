import fs from 'fs';
import path from 'path';
import type { CortexAppManifest } from './manifest';
import { readCortexAppManifest } from './manifest';
import { APPS_ROOT } from './paths';
import { readAppInstallState } from './state';
import { CHROME_DEVTOOLS_MCP_SERVER_NAME } from '../chrome-devtools-mcp';
import { GOOGLE_CLOUD_MCP_SERVER_NAME } from '../google-cloud-mcp';

/** Mirrors `assertSafeAppId`'s grammar, used to SKIP rather than to throw. */
const SAFE_APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function conflictingInstalledMcpName(manifest: CortexAppManifest): string | null {
  const incoming = new Set(manifest.surfaces.mcp.map((surface) => surface.name));
  if (incoming.size === 0) return null;
  if (incoming.has(CHROME_DEVTOOLS_MCP_SERVER_NAME)) return CHROME_DEVTOOLS_MCP_SERVER_NAME;
  if (incoming.has(GOOGLE_CLOUD_MCP_SERVER_NAME)) return GOOGLE_CLOUD_MCP_SERVER_NAME;
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(APPS_ROOT, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    // Directories only, and only ones whose name is a usable app id. The apps
    // root is an ordinary directory on a user's disk, so it collects things
    // nobody installed — `.DS_Store` above all. Passing one of those to
    // `readAppInstallState` throws `invalid_app_id` out of `appRoot`, and
    // because this runs on the way INTO every install, a single Finder
    // artifact made every App Store install fail with "Invalid app id."
    const id = entry.name;
    if (!entry.isDirectory() || !SAFE_APP_ID.test(id)) continue;
    if (id === manifest.id || readAppInstallState(id).status !== 'installed') continue;
    const other = readCortexAppManifest(path.join(APPS_ROOT, id, 'current', 'cortex-app.json'));
    if (!other) continue;
    const conflict = other.surfaces.mcp.find((surface) => incoming.has(surface.name));
    if (conflict) return conflict.name;
  }
  return null;
}

import fs from 'fs';
import path from 'path';
import { readCortexAppManifest, type CortexAppManifest } from '@/lib/appstore/manifest';
import { appPaths, APPS_ROOT } from '@/lib/appstore/paths';
import { readAppInstallState } from '@/lib/appstore/state';
import type { ResponseStyleDefinition, ResponseStyleRef } from './types';

export const MAX_RESPONSE_STYLE_BODY_BYTES = 16 * 1024;

/**
 * Read a declared style body without traversing package-controlled symlinks.
 * The installed root itself may be a deliberately linked Cortex state root, so
 * it is canonicalized once; every entry ancestor and the final file must then
 * be a non-link beneath that canonical directory.
 */
function readContainedResponseStyleBody(root: string, entry: string): Buffer | null {
  let canonicalRoot: string;
  try {
    canonicalRoot = fs.realpathSync(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const parts = entry.split('/');
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Response style entry is not contained in its installed package.');
  }
  let cursor = canonicalRoot;
  for (const part of parts.slice(0, -1)) {
    cursor = path.join(cursor, part);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(cursor); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Response style entry has an unsafe ancestor.');
  }
  const filePath = path.join(cursor, parts[parts.length - 1]!);
  let before: fs.Stats;
  try { before = fs.lstatSync(filePath); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (before.isSymbolicLink() || !before.isFile()) throw new Error('Response style entry is not a regular file.');
  const noFollow = fs.constants.O_NOFOLLOW ?? 0;
  let handle: number;
  try { handle = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    const stat = fs.fstatSync(handle);
    if (!stat.isFile() || stat.size > MAX_RESPONSE_STYLE_BODY_BYTES) {
      throw new Error('Response style entry is not a bounded regular file.');
    }
    const bytes = Buffer.alloc(stat.size);
    let read = 0;
    while (read < stat.size) {
      const chunk = fs.readSync(handle, bytes, read, stat.size - read, read);
      if (chunk <= 0) throw new Error('Response style entry is unreadable.');
      read += chunk;
    }
    return bytes;
  } finally {
    fs.closeSync(handle);
  }
}

function publicDefinition(appId: string, style: CortexAppManifest['surfaces']['responseStyles'][number]): ResponseStyleDefinition {
  return {
    id: style.id,
    appId,
    name: style.title,
    description: null,
    commandName: style.command || style.id,
    normalAliases: style.normalAliases,
  };
}

function installedManifest(appId: string): CortexAppManifest | null {
  try {
    if (readAppInstallState(appId).status !== 'installed') return null;
    const manifest = readCortexAppManifest(path.join(appPaths(appId).current, 'cortex-app.json'));
    return manifest?.id === appId ? manifest : null;
  } catch {
    // A corrupt third-party package must not make unrelated chat discovery fail.
    return null;
  }
}

/** Enumerates only successfully installed packages, never staging directories. */
export function listInstalledResponseStyles(): ResponseStyleDefinition[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(APPS_ROOT, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const manifest = installedManifest(entry.name);
    if (!manifest) return [];
    return manifest.surfaces.responseStyles.map((style) => publicDefinition(manifest.id, style));
  });
}

export function findInstalledResponseStyle(ref: ResponseStyleRef): ResponseStyleDefinition | null {
  const manifest = installedManifest(ref.appId);
  const style = manifest?.surfaces.responseStyles.find((entry) => entry.id === ref.styleId);
  return manifest && style ? publicDefinition(manifest.id, style) : null;
}

/** Verifies that activation reads a bounded regular file from the installed package. */
export function readInstalledResponseStyleBody(ref: ResponseStyleRef): string | null {
  const manifest = installedManifest(ref.appId);
  const style = manifest?.surfaces.responseStyles.find((entry) => entry.id === ref.styleId);
  if (!style) return null;
  try {
    const bytes = readContainedResponseStyleBody(appPaths(ref.appId).current, style.entry);
    const body = bytes?.toString('utf8').trim();
    return body || null;
  } catch {
    return null;
  }
}

/** Called by the installer before it records success. */
export function assertInstalledResponseStyleBodies(manifest: CortexAppManifest, root: string): void {
  for (const style of manifest.surfaces.responseStyles) {
    const bytes = readContainedResponseStyleBody(root, style.entry);
    if (!bytes || !bytes.toString('utf8').trim()) {
      throw new Error(`Response style "${style.id}" has no readable body.`);
    }
  }
}

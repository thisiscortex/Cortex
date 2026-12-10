import fs from 'fs';
import path from 'path';
import { readCortexAppManifest, type CortexAppManifest } from '@/lib/appstore/manifest';
import { appPaths, APPS_ROOT } from '@/lib/appstore/paths';
import { readAppInstallState } from '@/lib/appstore/state';
import type { FilePreviewHandler } from './types';

/**
 * Which installed app, if any, can display a given document type.
 *
 * Modelled on `lib/response-style/discovery.ts`: a core chat feature driven
 * entirely by installed manifests, with zero hardcoded app ids. Cortex ships no
 * list of document formats — the extension set is whatever the installed apps
 * claim, and uninstalling the last claimant removes the capability.
 */

function installedManifest(appId: string): CortexAppManifest | null {
  try {
    if (readAppInstallState(appId).status !== 'installed') return null;
    const manifest = readCortexAppManifest(path.join(appPaths(appId).current, 'cortex-app.json'));
    return manifest?.id === appId ? manifest : null;
  } catch {
    // Load-bearing swallow. This runs inside transcript rendering, so a corrupt
    // third-party package — or a package written for a newer manifest schema
    // after a Cortex downgrade — must degrade to "no chip", never throw into
    // the chat view.
    return null;
  }
}

function handlerOf(manifest: CortexAppManifest): FilePreviewHandler | null {
  const surface = manifest.surfaces.filePreview;
  if (!surface) return null;
  return { appId: manifest.id, title: surface.title, extensions: [...surface.extensions] };
}

/** Successfully installed packages only — never a staging directory. */
export function listInstalledFilePreviewHandlers(): FilePreviewHandler[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(APPS_ROOT, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .flatMap((entry) => {
      if (!entry.isDirectory()) return [];
      const manifest = installedManifest(entry.name);
      const handler = manifest ? handlerOf(manifest) : null;
      return handler ? [handler] : [];
    })
    .sort((a, b) => a.appId.localeCompare(b.appId));
}

/**
 * Every installed app claiming `extension`, appId-sorted; first wins.
 *
 * A list rather than one winner from day one. Two apps claiming `.pdf` is a
 * realistic future, and adding a picker later must not be a change to this
 * payload's shape — a caller that already receives an array only has to stop
 * taking `[0]`.
 */
export function filePreviewHandlersFor(extension: string): FilePreviewHandler[] {
  const wanted = extension.toLowerCase();
  return listInstalledFilePreviewHandlers().filter((handler) => handler.extensions.includes(wanted));
}

/** The app that would open this extension today, or null. */
export function filePreviewHandlerFor(extension: string): FilePreviewHandler | null {
  return filePreviewHandlersFor(extension)[0] ?? null;
}

/**
 * The full surface for one app, including its private `openPath` and service.
 *
 * Route-only: this is what actually talks to the app, and it is deliberately
 * not part of `FilePreviewHandler`, which reaches the renderer.
 */
export function filePreviewSurfaceOf(appId: string): {
  manifest: CortexAppManifest;
  surface: NonNullable<CortexAppManifest['surfaces']['filePreview']>;
} | null {
  const manifest = installedManifest(appId);
  const surface = manifest?.surfaces.filePreview;
  return manifest && surface ? { manifest, surface } : null;
}

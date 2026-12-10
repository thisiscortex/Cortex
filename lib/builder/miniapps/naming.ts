// What a mini app is called in a release. The name the app gives itself becomes
// the installed app's name; a slug of it names the bundle id, the installers and
// a new GitHub repository. Once the folder holds Builder's packaging config, the
// slug written there wins, so renaming an app never turns it into another one.

import fs from 'node:fs';
import path from 'node:path';
import { htmlTitle, type MiniAppSource } from '../mini-apps';
import { readMiniAppManifest } from '../../installed-apps/miniapp-manifest';
import { MINI_APP_KIT_CONFIG } from './kit';

const SLUG_MAX = 40;
const RELEASED_APP_ID = /^\s*appId: "app\.cortex\.miniapp\.([a-z0-9][a-z0-9-]{0,62})",/m;

function slugify(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, SLUG_MAX).replace(/-+$/, '');
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function packageProductName(dir: string): string | null {
  try {
    const name = (JSON.parse(readText(path.join(dir, 'package.json')) ?? 'null') as { productName?: unknown } | null)?.productName;
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch {
    return null; // an invalid package.json is reported by the sync itself
  }
}

function manifestName(dir: string): string | null {
  try {
    return readMiniAppManifest(dir)?.manifest.name?.trim() || null;
  } catch {
    return null;
  }
}

/** The app's own name: package.json, then its manifest, then its page title, then Builder's record. */
export function miniAppDisplayName(source: MiniAppSource): string {
  return packageProductName(source.path)
    ?? manifestName(source.path)
    ?? (source.entry ? htmlTitle(source.entry) : null)
    ?? source.name;
}

/** A slug derived from the source's key: unique per app, and what keeps Builder's own record of it. */
export function miniAppKeySlug(source: MiniAppSource): string {
  return slugify(source.key.replace(/^(?:gen|app):/, '')) || 'mini-app';
}

/** The release slug: the one this folder was already packaged under, else one made from the app's name. */
export function miniAppReleaseSlug(source: MiniAppSource, displayName: string): string {
  const released = RELEASED_APP_ID.exec(readText(path.join(source.path, MINI_APP_KIT_CONFIG)) ?? '')?.[1];
  // A name with no Latin letters or digits leaves nothing to build a slug from.
  return released ?? (slugify(displayName) || miniAppKeySlug(source));
}

/** `slug`, then `slug-2`, `slug-3`…: the names tried for a new repository, so another one is never reused. */
export function miniAppRepoNames(slug: string, attempts = 20): string[] {
  return Array.from({ length: attempts }, (_, index) => (index ? `${slug}-${index + 1}` : slug));
}

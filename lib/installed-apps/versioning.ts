import path from 'node:path';
import type { InstalledAppRecord } from './types';

function normalizedTitle(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function installedAppVersionFamily(filePath: string): string {
  return path.basename(filePath, path.extname(filePath))
    .toLowerCase()
    .replace(/(?:[\s._-]+(?:v|ver|version)?\d+(?:[._-]\d+)*)$/i, '')
    .replace(/(?:[\s._-]+(?:final|latest|new|updated|copy)(?:[\s._-]*\d+)?)$/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function relatedInstalledApps(
  apps: readonly InstalledAppRecord[],
  source: { provider: string; sessionId: string; path: string },
): InstalledAppRecord[] {
  return apps.filter((app) => app.source.provider === source.provider
    && app.source.sessionId === source.sessionId
    && app.source.path !== source.path);
}

export function suggestedInstalledAppUpdate(
  candidates: readonly InstalledAppRecord[],
  input: { title: string; path: string },
): InstalledAppRecord | null {
  if (candidates.length === 1) return candidates[0];
  const title = normalizedTitle(input.title);
  const family = installedAppVersionFamily(input.path);
  const strong = candidates.filter((app) => (title && normalizedTitle(app.title) === title)
    || (family && installedAppVersionFamily(app.source.path) === family));
  return strong.length === 1 ? strong[0] : null;
}

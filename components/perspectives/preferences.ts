import type { PerspectiveSummary } from '@/lib/perspectives/types';

export const PERSPECTIVE_PREFERENCES_KEY = 'cortex-perspective-preferences-v1';
export const PERSPECTIVE_LIBRARY_VIEW_KEY = 'cortex-perspective-library-view-v1';
export type PerspectiveLibraryView = 'list' | 'categories';

function normalizeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(id)))].slice(0, 100);
}

export function parsePerspectivePreferences(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as { version?: unknown; pinnedIds?: unknown };
    return value.version === 1 ? normalizeIds(value.pinnedIds) : null;
  } catch {
    return null;
  }
}

export function readPinnedPerspectiveIds(): string[] | null {
  if (typeof window === 'undefined') return null;
  return parsePerspectivePreferences(window.localStorage.getItem(PERSPECTIVE_PREFERENCES_KEY));
}

export function writePinnedPerspectiveIds(ids: string[]): string[] {
  const normalized = normalizeIds(ids);
  window.localStorage.setItem(PERSPECTIVE_PREFERENCES_KEY, JSON.stringify({ version: 1, pinnedIds: normalized }));
  return normalized;
}

export function pinnedPerspectives(perspectives: PerspectiveSummary[], pinnedIds: string[]): PerspectiveSummary[] {
  const byId = new Map(perspectives.map((perspective) => [perspective.id, perspective]));
  return pinnedIds.flatMap((id) => {
    const perspective = byId.get(id);
    return perspective ? [perspective] : [];
  });
}

export function movePinnedPerspective(ids: string[], sourceId: string, targetId: string): string[] {
  const sourceIndex = ids.indexOf(sourceId);
  const targetIndex = ids.indexOf(targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return ids;
  const next = [...ids];
  const [source] = next.splice(sourceIndex, 1);
  next.splice(targetIndex, 0, source);
  return next;
}

export function parsePerspectiveLibraryView(value: string | null): PerspectiveLibraryView {
  return value === 'categories' ? 'categories' : 'list';
}

export function readPerspectiveLibraryView(): PerspectiveLibraryView {
  return typeof window === 'undefined' ? 'list' : parsePerspectiveLibraryView(window.localStorage.getItem(PERSPECTIVE_LIBRARY_VIEW_KEY));
}

export function writePerspectiveLibraryView(value: PerspectiveLibraryView): PerspectiveLibraryView {
  window.localStorage.setItem(PERSPECTIVE_LIBRARY_VIEW_KEY, value);
  return value;
}

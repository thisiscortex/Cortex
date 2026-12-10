/** Pure project tag rules, shared by the store, its routes and the sidebar. */
export const UNTAGGED_FILTER_ID = 'untagged';
export const MAX_TAGS = 50;
export const MAX_TAG_NAME_LENGTH = 40;
/** The dark theme's `--cortex-accent`; a folder name's lightness follows the theme. */
const APP_PRIMARY_COLOR = '#19e08c';
const NEW_TAG_COLORS = [
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6',
  '#06b6d4', '#3b82f6', '#6366f1', '#a855f7', '#ec4899',
] as const;
export const TAG_COLOR_SWATCHES = [APP_PRIMARY_COLOR, ...NEW_TAG_COLORS] as const;

const HEX_COLOR = /^#[0-9a-f]{6}$/;

export interface ProjectTag { id: string; name: string; color: string }
export interface ProjectTagSummary extends ProjectTag { folderCount: number }
export interface ProjectTagAssignment { tagId?: string; color?: string }

export function normalizeTagColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const color = value.trim().toLowerCase();
  return HEX_COLOR.test(color) ? color : null;
}

/** A folder's own color wins over its tag's; null means it has neither. */
export function resolveFolderColor(
  assignment: ProjectTagAssignment | undefined,
  tags: readonly ProjectTag[],
): string | null {
  if (assignment?.color) return assignment.color;
  return tags.find((tag) => tag.id === assignment?.tagId)?.color ?? null;
}

export function folderTag(
  assignment: ProjectTagAssignment | undefined,
  tags: readonly ProjectTag[],
): ProjectTag | undefined {
  return tags.find((tag) => tag.id === assignment?.tagId);
}

/** Ticks no longer naming a tag are ignored, so deleting one can't hide folders. */
export function effectiveTagFilter(selected: readonly string[], tags: readonly ProjectTag[]): string[] {
  const known = new Set(tags.map((tag) => tag.id)).add(UNTAGGED_FILTER_ID);
  return selected.filter((id) => known.has(id));
}

/** Any ticked tag matches; nothing ticked shows every folder. */
export function projectMatchesTagFilter(
  assignment: ProjectTagAssignment | undefined,
  selected: readonly string[],
  tags: readonly ProjectTag[],
): boolean {
  if (!selected.length) return true;
  const tagId = tags.some((tag) => tag.id === assignment?.tagId) ? assignment?.tagId : undefined;
  return selected.includes(tagId ?? UNTAGGED_FILTER_ID);
}

export function nextTagColor(tags: readonly ProjectTag[]): string {
  const used = new Set(tags.map((tag) => tag.color));
  return NEW_TAG_COLORS.find((color) => !used.has(color)) ?? NEW_TAG_COLORS[tags.length % NEW_TAG_COLORS.length];
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import { PROJECT_TAGS_FILE } from '@/lib/paths';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';
import {
  MAX_TAGS,
  MAX_TAG_NAME_LENGTH,
  normalizeTagColor,
  type ProjectTag,
  type ProjectTagAssignment,
  type ProjectTagSummary,
} from '@/lib/project-tags-shared';

const SCHEMA_VERSION = 1;
const MAX_IDENTITY_LENGTH = 512;
const MAX_ASSIGNMENTS_PER_PROVIDER = 2000;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
/** Offered until the first write; afterwards deleting one keeps it deleted. */
const DEFAULT_TAGS: readonly ProjectTag[] = [
  { id: 'tag:technology', name: 'Technology', color: '#3b82f6' },
  { id: 'tag:learning', name: 'Learning', color: '#22c55e' },
  { id: 'tag:work', name: 'Work', color: '#f97316' },
  { id: 'tag:personal', name: 'Personal', color: '#a855f7' },
];

interface StoredAssignment extends ProjectTagAssignment {
  provider: EngineKind;
  slug: string;
}

interface ProjectTagStore {
  schemaVersion: 1;
  tags: ProjectTag[];
  assignments: StoredAssignment[];
}

export class ProjectTagError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'ProjectTagError';
  }
}

function validIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTITY_LENGTH
    && !CONTROL_CHARACTERS.test(value);
}

export function projectTagSlug(value: unknown): string {
  if (!validIdentity(value)) throw new ProjectTagError('A valid project slug is required.');
  return value;
}

function tagName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > MAX_TAG_NAME_LENGTH || CONTROL_CHARACTERS.test(name)) {
    throw new ProjectTagError(`A tag name must be 1 to ${MAX_TAG_NAME_LENGTH} characters.`);
  }
  return name;
}

function tagColor(value: unknown): string {
  const color = normalizeTagColor(value);
  if (!color) throw new ProjectTagError('A color must look like #rrggbb.');
  return color;
}

function validStoredTag(value: unknown): value is ProjectTag {
  const tag = value as Partial<ProjectTag> | null;
  return !!tag && validIdentity(tag.id) && typeof tag.name === 'string' && !!tag.name.trim()
    && tag.name.length <= MAX_TAG_NAME_LENGTH && normalizeTagColor(tag.color) === tag.color;
}

function canonicalAssignment(value: unknown, tagIds: ReadonlySet<string>): StoredAssignment | null {
  const item = value as Partial<StoredAssignment> | null;
  if (!item || !ENGINE_KINDS.includes(item.provider as EngineKind) || !validIdentity(item.slug)) return null;
  const tagId = item.tagId && tagIds.has(item.tagId) ? item.tagId : undefined;
  const color = normalizeTagColor(item.color) ?? undefined;
  if (!tagId && !color) return null;
  return { provider: item.provider as EngineKind, slug: item.slug, ...(tagId ? { tagId } : {}), ...(color ? { color } : {}) };
}

function readStore(filePath: string): ProjectTagStore {
  const defaults = (): ProjectTagStore => ({ schemaVersion: SCHEMA_VERSION, tags: [...DEFAULT_TAGS], assignments: [] });
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ProjectTagStore>;
    if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.tags) || !Array.isArray(parsed.assignments)) return defaults();
    const tags = new Map(parsed.tags.filter(validStoredTag).map((tag) => [tag.id, tag]));
    const ids = new Set(tags.keys());
    const assignments = new Map<string, StoredAssignment>();
    for (const value of parsed.assignments) {
      const item = canonicalAssignment(value, ids);
      if (item) assignments.set(`${item.provider}\0${item.slug}`, item);
    }
    return { schemaVersion: SCHEMA_VERSION, tags: [...tags.values()].slice(0, MAX_TAGS), assignments: [...assignments.values()] };
  } catch {
    return defaults();
  }
}

function writeStore(store: ProjectTagStore, filePath: string): void {
  writePrivateStateFileInSharedDirectory(filePath, `${JSON.stringify(store, null, 2)}\n`);
}

function assertNameFree(tags: readonly ProjectTag[], name: string, ownId?: string): void {
  const taken = tags.some((tag) => tag.id !== ownId && tag.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (taken) throw new ProjectTagError('A tag with this name already exists.', 409);
}

export function readProjectTags(filePath = PROJECT_TAGS_FILE): ProjectTagSummary[] {
  const store = readStore(filePath);
  return store.tags.map((tag) => ({
    ...tag,
    folderCount: store.assignments.filter((item) => item.tagId === tag.id).length,
  }));
}

export function createProjectTag(input: { name: unknown; color: unknown }, filePath = PROJECT_TAGS_FILE): ProjectTag {
  const store = readStore(filePath);
  if (store.tags.length >= MAX_TAGS) throw new ProjectTagError(`You can keep up to ${MAX_TAGS} tags. Delete one to add another.`);
  const name = tagName(input.name);
  assertNameFree(store.tags, name);
  const tag = { id: `tag:${crypto.randomUUID()}`, name, color: tagColor(input.color) };
  writeStore({ ...store, tags: [...store.tags, tag] }, filePath);
  return tag;
}

export function updateProjectTag(id: unknown, patch: { name?: unknown; color?: unknown }, filePath = PROJECT_TAGS_FILE): ProjectTag {
  const store = readStore(filePath);
  const current = store.tags.find((tag) => tag.id === id);
  if (!current) throw new ProjectTagError('The tag is no longer available.', 404);
  const name = patch.name === undefined ? current.name : tagName(patch.name);
  assertNameFree(store.tags, name, current.id);
  const next = { ...current, name, color: patch.color === undefined ? current.color : tagColor(patch.color) };
  writeStore({ ...store, tags: store.tags.map((tag) => tag.id === current.id ? next : tag) }, filePath);
  return next;
}

/** Folders using the tag become untagged and keep any color of their own. */
export function deleteProjectTag(id: unknown, filePath = PROJECT_TAGS_FILE): void {
  const store = readStore(filePath);
  if (!store.tags.some((tag) => tag.id === id)) throw new ProjectTagError('The tag is no longer available.', 404);
  const tags = store.tags.filter((tag) => tag.id !== id);
  const ids = new Set(tags.map((tag) => tag.id));
  const assignments = store.assignments.flatMap((item) => canonicalAssignment(item, ids) ?? []);
  writeStore({ ...store, tags, assignments }, filePath);
}

/** Only the slugs a caller already holds, so a Chat-Locked project's slug is never listed. */
export function readProjectTagAssignments(
  provider: EngineKind,
  slugs: readonly string[],
  filePath = PROJECT_TAGS_FILE,
): Record<string, ProjectTagAssignment> {
  const wanted = new Set(slugs);
  const result: Record<string, ProjectTagAssignment> = {};
  for (const { provider: owner, slug, ...assignment } of readStore(filePath).assignments) {
    if (owner === provider && wanted.has(slug)) result[slug] = assignment;
  }
  return result;
}

/** `undefined` keeps a field and `null` clears it; clearing both forgets the folder. */
export function setProjectTagAssignment(
  provider: EngineKind,
  slugValue: unknown,
  patch: { tagId?: unknown; color?: unknown },
  filePath = PROJECT_TAGS_FILE,
): ProjectTagAssignment {
  const slug = projectTagSlug(slugValue);
  const store = readStore(filePath);
  if (patch.tagId !== undefined && patch.tagId !== null && typeof patch.tagId !== 'string') throw new ProjectTagError('`tagId` must be a string or null.');
  if (patch.tagId && !store.tags.some((tag) => tag.id === patch.tagId)) throw new ProjectTagError('The tag is no longer available.', 404);
  const color = patch.color === undefined || patch.color === null ? patch.color : tagColor(patch.color);
  const own = (item: StoredAssignment) => item.provider === provider && item.slug === slug;
  const current = store.assignments.find(own);
  if (!current && store.assignments.filter((item) => item.provider === provider).length >= MAX_ASSIGNMENTS_PER_PROVIDER) {
    throw new ProjectTagError('The folder tag limit has been reached.');
  }
  const tagId = patch.tagId === undefined ? current?.tagId : patch.tagId;
  const nextColor = color === undefined ? current?.color : color;
  const next: ProjectTagAssignment = { ...(tagId ? { tagId: tagId as string } : {}), ...(nextColor ? { color: nextColor } : {}) };
  const others = store.assignments.filter((item) => !own(item));
  writeStore({ ...store, assignments: next.tagId || next.color ? [...others, { provider, slug, ...next }] : others }, filePath);
  return next;
}

/** Removes one project's tag and color after its deletion is proven. */
export function pruneProjectTagAssignment(provider: EngineKind, slugValue: unknown, filePath = PROJECT_TAGS_FILE): void {
  const slug = projectTagSlug(slugValue);
  const store = readStore(filePath);
  const assignments = store.assignments.filter((item) => item.provider !== provider || item.slug !== slug);
  if (assignments.length !== store.assignments.length) writeStore({ ...store, assignments }, filePath);
}

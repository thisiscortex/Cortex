import { KNOWN_TAGS } from './tags';

export const ALIAS_TARGETS = ['card', 'title', 'text', 'badge', 'list', 'list-item', 'table', 'table-row', 'table-cell', 'LinkCard'] as const;
type AliasTarget = (typeof ALIAS_TARGETS)[number];
export type TagBundle = { schema: 1; version: number; aliases: Record<string, AliasTarget> };

let activeAliases = new Map<string, AliasTarget>();
export function setTagAliases(aliases: TagBundle['aliases']) {
  activeAliases = new Map(Object.entries(aliases));
}

export function canonicalTag(name: string): string {
  return activeAliases.get(name) ?? name;
}

export function isKnownTag(name: string): boolean {
  return KNOWN_TAGS.has(name) || activeAliases.has(name);
}

export function parseTagBundle(value: unknown): TagBundle {
  const bundle = value as Partial<TagBundle> | null;
  if (!bundle || bundle.schema !== 1 || !Number.isSafeInteger(bundle.version) || bundle.version! < 1 ||
    !bundle.aliases || typeof bundle.aliases !== 'object' || Array.isArray(bundle.aliases)) {
    throw new Error('Invalid ChatGPT tag bundle');
  }
  const entries = Object.entries(bundle.aliases);
  if (entries.length > 100 || entries.some(([key, target]) =>
    !/^[A-Z][A-Za-z0-9]{1,59}$/.test(key) || KNOWN_TAGS.has(key) || !ALIAS_TARGETS.includes(target))) {
    throw new Error('Invalid ChatGPT tag alias');
  }
  return { schema: 1, version: bundle.version!, aliases: Object.fromEntries(entries) };
}

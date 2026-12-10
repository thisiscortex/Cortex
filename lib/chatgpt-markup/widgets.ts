/**
 * ChatGPT's data widgets (weather, sports, flights, finance, quizzes, …) arrive
 * as a tag plus the state its server resolved. Cortex draws them all from one
 * model: this turns any such state into a title, facts, rows and chips.
 */
type Row = Record<string, unknown>;

export interface WidgetRow { title: string; subtitle?: string; meta?: string[]; image?: string; url?: string }
export interface WidgetModel {
  label: string;
  title?: string;
  subtitle?: string;
  image?: string;
  url?: string;
  facts: [string, string][];
  chips: string[];
  rows: WidgetRow[];
  table?: { head: string[]; rows: string[][] };
  /** Groups, tabs or days that carry lists of their own; each is its own small model. */
  sections?: WidgetModel[];
}

const isRow = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const scalar = (value: unknown) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
const webUrl = (value: unknown) => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';

const TITLE = ['title', 'name', 'quote', 'headline', 'heading', 'label', 'subject', 'question', 'prompt', 'player_name', 'team_name', 'display_name', 'asset_display_name', 'symbol', 'text', 'query', 'trip_summary_label'];
const SUBTITLE = ['subtitle', 'description', 'summary', 'snippet', 'address', 'source_label', 'caption', 'body', 'detail', 'details'];
const IMAGE = ['image_url', 'thumbnail_url', 'logo_url', 'photo_url', 'icon_url', 'poster_url', 'image', 'thumbnail', 'logo', 'photo'];
const LINK = ['url', 'link', 'source_url', 'href', 'website'];
const SKIP = /(^|_)(id|ids|uuid|key|type|kind|token|hash|version|index|ref|refs|payload|schema|locale|locale_override|component_?name|variant|color|presentation|phase|mode|format|style|theme)$|^(id|_|show_|is_|has_|use_|enable|default_|share_)/i;

/** `home_team_score` → `Home team score`. */
export function humanize(key: string): string {
  const spaced = key.replace(/(?:_|^)(?:label|text)$/i, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** `WeatherWidgetV3WithSource` → `Weather`. */
export function labelFor(name: string): string {
  const base = name.replace(/WithSource$/, '').replace(/Widget(V\d+)?$/, '').replace(/V\d+$/, '').replace(/Dil$/, '');
  return humanize(base.replace(/^(Calculator|Ledger|Learning|Nba|Nfl|Mlb|Nhl|Epl|Ipl|F1|Wnba|Ncaamb|Ncaawb)(?=[A-Z])/, '$1 '));
}

const text = (value: unknown, limit = 160) => {
  const out = String(value).replace(/\s+/g, ' ').trim();
  return out.length > limit ? `${out.slice(0, limit - 1)}…` : out;
};
const first = (data: Row, keys: string[], pick: (value: unknown) => string) => {
  for (const key of keys) { const value = pick(data[key]); if (value) return value; }
  return '';
};
const plain = (value: unknown) => scalar(value) && String(value).trim() && !webUrl(value) ? text(value) : '';

/** Short scalar fields worth showing, nested objects flattened one level. */
function facts(data: Row, used: Set<string>): [string, string][] {
  const out: [string, string][] = [];
  const add = (key: string, value: unknown) => {
    if (SKIP.test(key) || !scalar(value) || webUrl(value) || value === '') return;
    const shown = typeof value === 'boolean' ? (value ? 'Yes' : 'No') : text(value, 120);
    if (shown) out.push([humanize(key), shown]);
  };
  for (const [key, value] of Object.entries(data)) {
    if (used.has(key)) continue;
    if (isRow(value)) for (const [inner, deep] of Object.entries(value).slice(0, 6)) add(`${key} ${inner}`, deep);
    else add(key, value);
  }
  return out.slice(0, 14);
}

function oneRow(item: unknown): WidgetRow | null {
  if (scalar(item)) return plain(item) ? { title: plain(item) } : null;
  if (!isRow(item)) return null;
  const used = new Set<string>();
  const title = first(item, TITLE, plain);
  const subtitle = first(item, SUBTITLE, plain);
  for (const key of [...TITLE, ...SUBTITLE]) if (plain(item[key])) used.add(key);
  const meta = facts(item, used).slice(0, 4).map(([key, value]) => `${key}: ${value}`);
  const image = first(item, IMAGE, webUrl);
  const url = first(item, LINK, webUrl);
  if (!title && !subtitle && !meta.length) return null;
  return { title: title || subtitle || meta[0], ...(title && subtitle ? { subtitle } : {}), ...(meta.length ? { meta } : {}), ...(image ? { image } : {}), ...(url ? { url } : {}) };
}

/** Rows that share three or more short scalar columns read better as a table. */
function tableOf(items: Row[]): WidgetModel['table'] {
  if (items.length < 2) return undefined;
  const keys = Object.keys(items[0]).filter(key => !SKIP.test(key) && items.every(item => item[key] === undefined || (scalar(item[key]) && !webUrl(item[key]))));
  if (keys.length < 3 || keys.length > 8) return undefined;
  return { head: keys.map(humanize), rows: items.slice(0, 40).map(item => keys.map(key => item[key] === undefined ? '' : text(item[key], 60))) };
}

/** Where the lists are: the largest arrays of objects or short strings, by key. */
function lists(data: Row): [string, unknown[]][] {
  return Object.entries(data).flatMap(([key, value]) => Array.isArray(value) && value.length && !SKIP.test(key) ? [[key, value] as [string, unknown[]]] : []);
}

export function describeWidget(name: string, input: unknown, depth = 0): WidgetModel {
  const data = isRow(input) ? input : {};
  const model: WidgetModel = { label: labelFor(name), facts: [], chips: [], rows: [] };
  const used = new Set<string>();
  const title = first(data, TITLE, plain);
  const subtitle = first(data, SUBTITLE.filter(key => key !== 'body'), plain) || first(data, ['body'], plain);
  if (title) { model.title = title; for (const key of TITLE) if (plain(data[key])) { used.add(key); break; } }
  if (subtitle) { model.subtitle = subtitle; for (const key of SUBTITLE) if (plain(data[key])) { used.add(key); break; } }
  model.image = first(data, IMAGE, webUrl) || undefined;
  model.url = first(data, LINK, webUrl) || undefined;
  for (const [key, value] of lists(data)) {
    used.add(key);
    const objects = value.filter(isRow);
    // Items that hold lists of their own (tabs, groups, days) are sections, not flat rows.
    if (depth < 3 && objects.length && objects.length <= 16 && objects.some(item => lists(item).length)) {
      for (const item of objects) {
        const section = describeWidget(first(item, TITLE, plain), item, depth + 1);
        section.label = first(item, TITLE, plain);
        if (hasContent(section)) (model.sections ||= []).push(section);
      }
      continue;
    }
    const pairs = objects.map(item => [first(item, ['label', 'name', 'title'], plain), first(item, ['value', 'text', 'amount', 'price'], plain)]);
    if (objects.length === value.length && pairs.every(([key, text]) => key && text) && objects.every(item => Object.keys(item).length <= 3)) {
      model.facts.push(...pairs.map(([key, text]) => [key, text] as [string, string]).slice(0, 14));
    } else if (objects.length >= value.length / 2) {
      const table = !model.table ? tableOf(objects) : undefined;
      if (table) model.table = table;
      else model.rows.push(...objects.flatMap(item => oneRow(item) || []).slice(0, 24));
    } else {
      model.chips.push(...value.filter(scalar).map(item => plain(item)).filter(Boolean).slice(0, 24));
    }
  }
  // Nested single objects (a `video`, a `product`, a `team`) read like rows of their own.
  for (const [key, value] of Object.entries(data)) {
    if (used.has(key) || !isRow(value)) continue;
    const nested = oneRow(value);
    if (nested && (nested.image || nested.url || nested.meta?.length)) { model.rows.push(nested); used.add(key); }
  }
  model.facts = [...model.facts, ...facts(data, used)].slice(0, 20);
  return model;
}

export const hasContent = (model: WidgetModel) =>
  Boolean(model.sections?.length || model.title || model.subtitle || model.facts.length || model.chips.length || model.rows.length || model.table);

const MAX_DEPTH = 10;
const MAX_ITEMS = 40;

/** A bounded, plain-data copy of a resolved state, safe to put in a tag. */
export function plainState(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > 400 ? value.slice(0, 400) : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map(item => plainState(item, depth + 1)).filter(item => item !== undefined);
  if (!isRow(value)) return undefined;
  const out: Row = {};
  for (const [key, inner] of Object.entries(value).slice(0, 60)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const copy = plainState(inner, depth + 1);
    if (copy !== undefined && !(Array.isArray(copy) && !copy.length)) out[key] = copy;
  }
  return out;
}

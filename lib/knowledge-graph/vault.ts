import fs from 'fs';
import path from 'path';
import { KNOWLEDGE_GRAPH_DIR } from '../paths';
import {
  DOC_KINDS,
  ENTITY_TYPES,
  type DocKind,
  type EntityNode,
  type EntityType,
  type GraphEdge,
  type GraphStats,
  type IndexedDoc,
  type KnowledgeGraph,
} from './types';

/**
 * The Obsidian vault IS the source of truth for the knowledge graph.
 *
 * A rebuild WRITES markdown notes (frontmatter + `[[wikilinks]]`) under
 * `<vault>/Knowledge Graph/`; every read PARSES those notes back into an
 * in-memory `KnowledgeGraph`. So a note the user edits in Obsidian — a fixed
 * summary, an added/removed `[[link]]`, a merged entity — is authoritative and
 * shows up on the next query. There is deliberately no private JSON store that
 * could drift from what the user sees in Obsidian.
 *
 * We own the writer, so the on-disk format is a constrained, deterministic
 * subset of Markdown+YAML that needs no YAML dependency to parse — while still
 * being valid Obsidian frontmatter. All parsing is defensive: a malformed or
 * hand-broken note is skipped, never fatal.
 */

const ENTITIES_DIR = path.join(KNOWLEDGE_GRAPH_DIR, 'Entities');
const SOURCES_DIR = path.join(KNOWLEDGE_GRAPH_DIR, 'Sources');

// Reparsing the whole vault on every keystroke would be wasteful; cache the
// parsed graph briefly and invalidate on the KG area's newest mtime. Mirrors the
// short-lived projectsCache in lib/sessions.ts.
const PARSE_CACHE_MS = 5_000;
let parseCache: { at: number; signature: string; graph: KnowledgeGraph } | null = null;

export function emptyGraph(): KnowledgeGraph {
  const base = { docs: {}, nodes: {}, edges: [] as GraphEdge[] };
  return { version: 1, builtAt: 0, ...base, stats: computeStats(base) };
}

export function computeStats(graph: Pick<KnowledgeGraph, 'docs' | 'nodes' | 'edges'>): GraphStats {
  const docsByKind: Record<string, number> = Object.fromEntries(DOC_KINDS.map((k) => [k, 0]));
  for (const doc of Object.values(graph.docs)) docsByKind[doc.kind] = (docsByKind[doc.kind] || 0) + 1;
  const entitiesByType: Record<string, number> = Object.fromEntries(ENTITY_TYPES.map((t) => [t, 0]));
  for (const node of Object.values(graph.nodes)) entitiesByType[node.type] = (entitiesByType[node.type] || 0) + 1;
  return {
    docs: Object.keys(graph.docs).length,
    docsByKind,
    entities: Object.keys(graph.nodes).length,
    entitiesByType,
    edges: graph.edges.length,
  };
}

// ── Names & escaping ───────────────────────────────────────────────────────

// Obsidian resolves `[[links]]` by note basename, and these characters are
// illegal in filenames / break wikilink syntax. Collapse them to spaces so a
// note name is always a safe, human-readable label.
export function sanitizeName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100) || 'untitled';
}

// A short, stable suffix so two docs with the same title don't collide.
function shortHash(input: string): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (Math.imul(31, h) + input.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36).slice(0, 4).padStart(4, '0');
}

// ── Frontmatter (constrained subset) ───────────────────────────────────────

function serializeFrontmatter(fields: Record<string, string | number | string[] | undefined>): string {
  const lines: string[] = ['---'];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === '') continue;
    if (Array.isArray(value)) {
      if (!value.length) continue;
      lines.push(`${key}: [${value.map((v) => sanitizeInline(v)).join(', ')}]`);
    } else {
      lines.push(`${key}: ${typeof value === 'number' ? value : sanitizeInline(String(value))}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

// Frontmatter values are single-line; strip newlines and the array/link
// delimiters that would confuse the tolerant parser below.
function sanitizeInline(value: string): string {
  return value.replace(/[\r\n[\]]+/g, ' ').trim();
}

interface ParsedFrontmatter {
  fields: Record<string, string>;
  body: string;
}

function parseFrontmatter(content: string): ParsedFrontmatter {
  if (!content.startsWith('---')) return { fields: {}, body: content };
  const end = content.indexOf('\n---', 3);
  if (end === -1) return { fields: {}, body: content };
  const block = content.slice(3, end).trim();
  const body = content.slice(end + 4).replace(/^\r?\n/, '');
  const fields: Record<string, string> = {};
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (m) fields[m[1]] = m[2].trim();
  }
  return { fields, body };
}

function parseArrayField(raw: string | undefined): string[] {
  if (!raw) return [];
  const inner = raw.replace(/^\[/, '').replace(/\]$/, '');
  return inner.split(',').map((s) => s.trim()).filter(Boolean);
}

// ── Wikilinks & sections ───────────────────────────────────────────────────

const WIKILINK_RE = /\[\[([^\]|]+?)(?:\|[^\]]+?)?\]\](?:\s*\((\d+)\))?/g;

// Extract `[[Target]]` (and optional `(weight)`) links from a chunk of markdown.
function extractWikiLinks(text: string): Array<{ target: string; weight: number }> {
  const out: Array<{ target: string; weight: number }> = [];
  let m: RegExpExecArray | null;
  WIKILINK_RE.lastIndex = 0;
  while ((m = WIKILINK_RE.exec(text)) !== null) {
    const target = m[1].trim();
    if (target) out.push({ target, weight: m[2] ? Number(m[2]) : 1 });
  }
  return out;
}

// Return the markdown under a `## Heading` up to the next `## ` (or end).
function sectionBody(body: string, heading: string): string {
  const re = new RegExp(`(^|\\n)##\\s+${heading}\\s*\\n`, 'i');
  const m = body.match(re);
  if (!m) return '';
  const start = m.index! + m[0].length;
  const rest = body.slice(start);
  const next = rest.search(/\n##\s+/);
  return next === -1 ? rest : rest.slice(0, next);
}

// ── Writing ────────────────────────────────────────────────────────────────

/** Remove the generated KG area so a rebuild never leaves stale notes behind. */
export function clearGraphArea(graphDir: string = KNOWLEDGE_GRAPH_DIR): void {
  try {
    fs.rmSync(graphDir, { recursive: true, force: true });
  } catch {
    /* nothing to clear */
  }
}

function writeNote(dir: string, basename: string, content: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${basename}.md`), content, 'utf8');
}

/**
 * Persist an in-memory graph as the vault's notes. This MUST be the inverse of
 * parseVault so the graph round-trips: write entity + source notes whose
 * `[[links]]` encode exactly the edges parseVault reconstructs.
 */
export function writeGraphToVault(
  graph: KnowledgeGraph,
  graphDir: string = KNOWLEDGE_GRAPH_DIR,
  entityCountsByDoc: ReadonlyMap<string, ReadonlyMap<string, number>> = new Map(),
): void {
  clearGraphArea(graphDir);
  fs.mkdirSync(graphDir, { recursive: true });
  const entitiesDir = path.join(graphDir, 'Entities');
  const sourcesDir = path.join(graphDir, 'Sources');

  // Resolve every entity/doc id to a unique note basename up front so links can
  // reference them by name (how Obsidian resolves `[[links]]`).
  const entityNote = assignEntityNoteNames(graph.nodes);
  const docNote = assignDocNoteNames(graph.docs);

  // Precompute entity → related-entity edges (weighted) for the "## Related"
  // section. All entity↔entity edges collapse to "related" on disk; search
  // derives people/bugs/decisions from neighbour *type*, not edge kind.
  const related = new Map<string, Array<{ id: string; weight: number }>>();
  for (const edge of graph.edges) {
    if (edge.rel === 'appears-in') continue;
    if (!graph.nodes[edge.from] || !graph.nodes[edge.to]) continue;
    pushRelated(related, edge.from, edge.to, edge.weight);
    pushRelated(related, edge.to, edge.from, edge.weight);
  }

  for (const node of Object.values(graph.nodes)) {
    const appearsIn = node.docIds
      .filter((id) => docNote.has(id))
      .map((id) => `- [[${docNote.get(id)}]]`);
    const rel = (related.get(node.id) || [])
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 40)
      .map(({ id, weight }) => `- [[${entityNote.get(id)}]]${weight > 1 ? ` (${weight})` : ''}`);

    const front = serializeFrontmatter({
      kg: 'entity',
      id: node.id,
      type: node.type,
      name: node.name,
      aliases: node.aliases,
      mentions: node.mentions,
    });
    const parts = [front, '', node.summary || `${node.name} (${node.type}).`];
    if (appearsIn.length) parts.push('', '## Appears in', appearsIn.join('\n'));
    if (rel.length) parts.push('', '## Related', rel.join('\n'));
    writeNote(path.join(entitiesDir, titleCase(node.type)), entityNote.get(node.id)!, parts.join('\n') + '\n');
  }

  for (const doc of Object.values(graph.docs)) {
    const entityLinks = Object.values(graph.nodes)
      .filter((n) => n.docIds.includes(doc.id))
      .map((n) => `- [[${entityNote.get(n.id)}]]`);
    const front = serializeFrontmatter({
      kg: 'source',
      id: doc.id,
      kind: doc.kind,
      title: doc.title,
      project: doc.project,
      path: doc.path,
      author: doc.author,
      url: doc.url,
      timestamp: doc.timestamp,
    });
    const parts = [front, '', doc.snippet || ''];
    if (entityLinks.length) parts.push('', '## Entities', entityLinks.join('\n'));
    const entityCounts = entityCountsByDoc.get(doc.id);
    if (entityCounts?.size) {
      parts.push('', '## Entity Counts', [...entityCounts.entries()].map(([id, count]) => `- ${id} = ${count}`).join('\n'));
    }
    writeNote(path.join(sourcesDir, doc.kind), docNote.get(doc.id)!, parts.join('\n') + '\n');
  }
}

function pushRelated(map: Map<string, Array<{ id: string; weight: number }>>, from: string, to: string, weight: number) {
  const list = map.get(from) || [];
  const existing = list.find((e) => e.id === to);
  if (existing) existing.weight = Math.max(existing.weight, weight);
  else list.push({ id: to, weight });
  map.set(from, list);
}

// Assign a unique, human-readable note basename to each entity. Names can
// collide across types (a file "Inventory" and a feature "Inventory"), so
// disambiguate the loser with its type.
function assignEntityNoteNames(nodes: Record<string, EntityNode>): Map<string, string> {
  const taken = new Set<string>();
  const result = new Map<string, string>();
  for (const node of Object.values(nodes)) {
    let base = sanitizeName(node.name);
    if (taken.has(base.toLowerCase())) base = sanitizeName(`${node.name} (${node.type})`);
    let name = base;
    let n = 2;
    while (taken.has(name.toLowerCase())) name = `${base} ${n++}`;
    taken.add(name.toLowerCase());
    result.set(node.id, name);
  }
  return result;
}

function assignDocNoteNames(docs: Record<string, IndexedDoc>): Map<string, string> {
  const taken = new Set<string>();
  const result = new Map<string, string>();
  for (const doc of Object.values(docs)) {
    const base = sanitizeName(`${doc.kind} - ${doc.title}`);
    let name = `${base} ${shortHash(doc.id)}`;
    let n = 2;
    while (taken.has(name.toLowerCase())) name = `${base} ${shortHash(doc.id)} ${n++}`;
    taken.add(name.toLowerCase());
    result.set(doc.id, name);
  }
  return result;
}

function titleCase(type: EntityType): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

// ── Incremental upsert (single-note reads/writes, no full-vault rebuild) ───
//
// Used by the auto per-turn heuristic update and the manual per-conversation
// LLM sync (see lib/knowledge-graph/index.ts's recordChatTurn/
// syncConversationWithLlm). Unlike writeGraphToVault (which always clears and
// rewrites every note from a from-scratch in-memory graph), these touch only
// the notes a single new document's extracted entities actually affect.

// Entity ids are always `${type}:${slug}`, so the type is directly decodable
// — exported for the incremental upsert path in index.ts, which needs it for
// entities it only knows by id (e.g. one whose contribution just dropped to
// zero and so isn't present in a fresh extraction to read the type from).
export function entityTypeFromId(id: string): EntityType {
  const t = id.split(':')[0];
  return normalizeEntityType(t);
}

function normalizeEntityType(type: string): EntityType {
  return sanitizeName(type).toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'concept';
}

function existingBasenames(dir: string): Set<string> {
  try {
    return new Set(fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3).toLowerCase()));
  } catch {
    return new Set();
  }
}

function uniqueBasename(taken: Set<string>, base: string): string {
  let name = base;
  let n = 2;
  while (taken.has(name.toLowerCase())) name = `${base} ${n++}`;
  return name;
}

function mintEntityBasename(type: EntityType, name: string): string {
  const dir = path.join(ENTITIES_DIR, titleCase(type));
  const taken = existingBasenames(dir);
  let base = sanitizeName(name);
  if (taken.has(base.toLowerCase())) base = sanitizeName(`${name} (${type})`);
  return uniqueBasename(taken, base);
}

function mintDocBasename(doc: IndexedDoc): string {
  const dir = path.join(SOURCES_DIR, doc.kind);
  const taken = existingBasenames(dir);
  const base = sanitizeName(`${doc.kind} - ${doc.title}`);
  return uniqueBasename(taken, `${base} ${shortHash(doc.id)}`);
}

/** Scan `dir` (recursively) for a note whose frontmatter `id` field matches. */
function findNoteByFrontmatterId(dir: string, id: string): string | null {
  for (const file of walkMarkdown(dir)) {
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const { fields } = parseFrontmatter(raw);
    if (fields.id === id) return file;
  }
  return null;
}

export function findEntityNotePath(id: string): string | null {
  return findNoteByFrontmatterId(path.join(ENTITIES_DIR, titleCase(entityTypeFromId(id))), id);
}

export function findDocNotePath(id: string, kind: DocKind): string | null {
  return findNoteByFrontmatterId(path.join(SOURCES_DIR, kind), id);
}

/** Whether a doc (of the given kind) already has a note — the idempotency
 * check for immutable per-turn docs: if it exists, it was already fully and
 * correctly processed, so extraction never needs to run twice for it. */
export function docExists(id: string, kind: DocKind): boolean {
  return findDocNotePath(id, kind) !== null;
}

/** Resolve (or mint) the note basename an entity id should use, without
 * writing anything — lets a caller line up every touched entity's basename
 * (e.g. for co-occurrence links) before doing a single write pass per note. */
export function resolveEntityNoteName(id: string, type: EntityType, name: string): string {
  const existing = findEntityNotePath(id);
  return existing ? path.basename(existing, '.md') : mintEntityBasename(type, name);
}

function nonEmptyLines(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean);
}

function linkTargetMatches(line: string, basename: string): boolean {
  return line === `- [[${basename}]]` || line.startsWith(`- [[${basename}]] (`);
}

function parseLineWeight(line: string): number {
  const m = line.match(/\((\d+)\)\s*$/);
  return m ? Number(m[1]) : 1;
}

interface EntityNoteState {
  id: string;
  raw: string;
  basename: string;
  name: string;
  aliases: string[];
  mentions: number;
  summary: string;
  appearsInLines: string[]; // raw "- [[...]]" lines, unparsed
  relatedLines: string[];
}

function readEntityNoteState(id: string): EntityNoteState | null {
  const filePath = findEntityNotePath(id);
  if (!filePath) return null;
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  return parseEntityNoteState(filePath, id, raw);
}

function parseEntityNoteState(filePath: string, id: string, raw: string): EntityNoteState {
  const { fields, body } = parseFrontmatter(raw);
  return {
    id,
    raw,
    basename: path.basename(filePath, '.md'),
    name: fields.name || path.basename(filePath, '.md'),
    aliases: parseArrayField(fields.aliases),
    mentions: fields.mentions ? Number(fields.mentions) : 0,
    summary: body.split(/\n##\s+/)[0].trim(),
    appearsInLines: nonEmptyLines(sectionBody(body, 'Appears in')),
    relatedLines: nonEmptyLines(sectionBody(body, 'Related')),
  };
}

/**
 * Read the "## Entity Counts" ledger off a doc note — how many mentions THIS
 * doc previously contributed to each entity. Only the mutable
 * whole-conversation LLM-sync doc needs this (to diff a fresh extraction
 * against its own prior contribution instead of double-adding on repeat
 * syncs); immutable per-turn docs never re-run extraction, so they never
 * need to know what they contributed last time.
 */
export function readDocEntityLedger(id: string, kind: DocKind): Map<string, number> {
  const filePath = findDocNotePath(id, kind);
  if (!filePath) return new Map();
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return new Map();
  }
  const { body } = parseFrontmatter(raw);
  const out = new Map<string, number>();
  for (const line of nonEmptyLines(sectionBody(body, 'Entity Counts'))) {
    const m = line.match(/^-\s*(\S+)\s*=\s*(\d+)\s*$/);
    if (m) out.set(m[1], Number(m[2]));
  }
  return out;
}

export function readDocContributionStatus(id: string, kind: DocKind): 'absent' | 'attributed' | 'unattributed' {
  const filePath = findDocNotePath(id, kind);
  if (!filePath) return 'absent';
  try {
    const { body } = parseFrontmatter(fs.readFileSync(filePath, 'utf8'));
    const links = extractWikiLinks(sectionBody(body, 'Entities'));
    const ledger = parseStrictEntityLedger(body);
    return ledger && ledger.size === links.length ? 'attributed' : 'unattributed';
  } catch {
    return 'unattributed';
  }
}

/**
 * Upsert one entity's note in place: apply a signed mention delta (positive
 * for a fresh contribution, negative when a doc's re-extraction found less
 * than it did last time), merge an alias, and add an "appears in" link and/or
 * "related" co-occurrence links if not already present. Creates the note
 * (minting a fresh basename) the first time this entity is ever seen.
 *
 * Mutable document re-sync passes both add/remove link decisions so stale
 * backlinks and co-occurrence weights cannot outlive the source contribution.
 */
export function upsertEntityNote(params: {
  id: string;
  type: EntityType;
  // The extraction's surface form: becomes the canonical name the first time
  // this entity is ever seen, or — if the entity already has an established
  // name from an earlier doc — gets recorded as an alias instead of
  // overwriting it, so the display name never flip-flops between docs.
  name: string;
  mentionDelta: number;
  appearsInLink?: string; // a doc note basename
  removeAppearsInLink?: string;
  relatedLinks?: Array<{ basename: string; weightDelta: number }>; // other touched entities
}): string {
  const { id, type, mentionDelta, appearsInLink, removeAppearsInLink, relatedLinks } = params;
  const existing = readEntityNoteState(id);
  const name = existing?.name || params.name;

  const mentions = Math.max(0, (existing?.mentions || 0) + mentionDelta);
  const aliases = existing ? [...existing.aliases] : [];
  if (params.name !== name && !aliases.includes(params.name)) aliases.push(params.name);

  const appearsInLines = existing ? [...existing.appearsInLines] : [];
  if (appearsInLink) {
    const line = `- [[${appearsInLink}]]`;
    if (!appearsInLines.includes(line)) appearsInLines.push(line);
  }
  if (removeAppearsInLink) {
    const index = appearsInLines.findIndex((line) => linkTargetMatches(line, removeAppearsInLink));
    if (index >= 0) appearsInLines.splice(index, 1);
  }

  const relatedLines = existing ? [...existing.relatedLines] : [];
  for (const { basename, weightDelta } of relatedLinks || []) {
    const idx = relatedLines.findIndex((l) => linkTargetMatches(l, basename));
    const newWeight = (idx === -1 ? 0 : parseLineWeight(relatedLines[idx])) + weightDelta;
    if (newWeight <= 0) {
      if (idx >= 0) relatedLines.splice(idx, 1);
      continue;
    }
    const line = `- [[${basename}]]${newWeight > 1 ? ` (${newWeight})` : ''}`;
    if (idx === -1) relatedLines.push(line);
    else relatedLines[idx] = line;
  }

  const basename = existing?.basename || mintEntityBasename(type, name);
  if (mentions === 0 && !appearsInLines.length && !relatedLines.length) {
    if (existing) fs.rmSync(path.join(ENTITIES_DIR, titleCase(type), `${basename}.md`), { force: true });
    return basename;
  }
  const summary = existing?.summary || `${name} (${type}).`;
  const front = serializeFrontmatter({ kg: 'entity', id, type, name, aliases, mentions });
  const parts = [front, '', summary];
  if (appearsInLines.length) parts.push('', '## Appears in', appearsInLines.join('\n'));
  if (relatedLines.length) parts.push('', '## Related', relatedLines.join('\n'));
  writeNote(path.join(ENTITIES_DIR, titleCase(type)), basename, parts.join('\n') + '\n');
  return basename;
}

/**
 * Upsert one source/doc note. `entityLinks` becomes the complete "## Entities"
 * section (replaced wholesale — the caller passes every entity this doc
 * currently touches, not a delta) and `entityCounts`, when given, becomes the
 * "## Entity Counts" ledger (omit for immutable turn-docs, which never need
 * to diff against their own past contribution).
 */
export function upsertSourceNote(
  doc: IndexedDoc,
  entityLinks: string[],
  entityCounts?: Map<string, number>,
  bodyMarkdown?: string,
): string {
  const existingPath = findDocNotePath(doc.id, doc.kind);
  const basename = existingPath ? path.basename(existingPath, '.md') : mintDocBasename(doc);
  const front = serializeFrontmatter({
    kg: 'source',
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    project: doc.project,
    path: doc.path,
    author: doc.author,
    url: doc.url,
    timestamp: doc.timestamp,
  });
  const parts = [front, '', bodyMarkdown?.trim() || doc.snippet || ''];
  if (entityLinks.length) parts.push('', '## Entities', entityLinks.map((b) => `- [[${b}]]`).join('\n'));
  if (entityCounts && entityCounts.size) {
    parts.push('', '## Entity Counts', [...entityCounts.entries()].map(([eid, c]) => `- ${eid} = ${c}`).join('\n'));
  }
  writeNote(path.join(SOURCES_DIR, doc.kind), basename, parts.join('\n') + '\n');
  return basename;
}

export interface SessionContributionTarget {
  providerKind: string;
  slug: string;
  sessionId: string;
}

export type SessionContributionRemoval =
  | { removed: true; removedDocs: number }
  | { removed: false; removedDocs: 0; reason: 'ownership-unproven' };

interface RemovableSource {
  filePath: string;
  basename: string;
  entityIds: string[];
  ledger: Map<string, number>;
}

/** Caller must hold the graph lock. Aborts before mutation unless every
 * contribution can be attributed exactly to a per-document ledger. */
export function removeSessionContributionsFromVault(
  targets: readonly SessionContributionTarget[],
): SessionContributionRemoval {
  const targetKeys = new Set(targets.map((target) => `${target.providerKind}:${target.slug}/${target.sessionId}`));
  if (!targetKeys.size) return { removed: true, removedDocs: 0 };

  const entityByBasename = new Map<string, { id: string; filePath: string; state: EntityNoteState }>();
  const entityById = new Map<string, { id: string; filePath: string; state: EntityNoteState }>();
  for (const filePath of walkMarkdown(ENTITIES_DIR)) {
    const raw = readText(filePath);
    if (raw === null) return ownershipUnproven();
    const { fields } = parseFrontmatter(raw);
    if (fields.kg !== 'entity' || !fields.id) return ownershipUnproven();
    const basenameKey = path.basename(filePath, '.md').toLowerCase();
    if (entityByBasename.has(basenameKey) || entityById.has(fields.id)) return ownershipUnproven();
    const state = parseEntityNoteState(filePath, fields.id, raw);
    const entity = { id: fields.id, filePath, state };
    entityByBasename.set(basenameKey, entity);
    entityById.set(fields.id, entity);
  }

  const sources: RemovableSource[] = [];
  const allSources: RemovableSource[] = [];
  const sourceIds = new Set<string>();
  for (const filePath of walkMarkdown(SOURCES_DIR)) {
    const raw = readText(filePath);
    if (raw === null) return ownershipUnproven();
    const { fields, body } = parseFrontmatter(raw);
    if (fields.kg !== 'source' || !fields.id) return ownershipUnproven();
    if (sourceIds.has(fields.id)) return ownershipUnproven();
    sourceIds.add(fields.id);

    const entityIds: string[] = [];
    for (const link of extractWikiLinks(sectionBody(body, 'Entities'))) {
      const entity = entityByBasename.get(link.target.toLowerCase());
      if (!entity || entityIds.includes(entity.id)) return ownershipUnproven();
      entityIds.push(entity.id);
    }
    const ledger = parseStrictEntityLedger(body);
    if (!ledger || ledger.size !== entityIds.length || entityIds.some((id) => !ledger.has(id))) {
      return ownershipUnproven();
    }
    const source = { filePath, basename: path.basename(filePath, '.md'), entityIds, ledger };
    allSources.push(source);
    if (isTargetConversationDoc(fields.id, targetKeys)) sources.push(source);
  }
  if (!sources.length) return { removed: true, removedDocs: 0 };

  for (const entity of entityById.values()) {
    for (const source of sources) {
      const hasBacklink = entity.state.appearsInLines.some((line) => linkTargetMatches(line, source.basename));
      if (hasBacklink !== source.ledger.has(entity.id)) return ownershipUnproven();
    }
  }

  const attributedMentions = new Map<string, number>();
  const attributedBacklinks = new Map<string, Set<string>>();
  const attributedRelated = new Map<string, Map<string, number>>();
  for (const source of allSources) {
    for (const [id, count] of source.ledger) {
      attributedMentions.set(id, (attributedMentions.get(id) || 0) + count);
      const backlinks = attributedBacklinks.get(id) || new Set<string>();
      backlinks.add(source.basename.toLowerCase()); attributedBacklinks.set(id, backlinks);
    }
    for (let i = 0; i < source.entityIds.length; i++) {
      for (let j = i + 1; j < source.entityIds.length; j++) {
        const [left, right] = [source.entityIds[i], source.entityIds[j]].sort();
        const leftRelated = attributedRelated.get(left) || new Map<string, number>();
        leftRelated.set(right, (leftRelated.get(right) || 0) + 1); attributedRelated.set(left, leftRelated);
        const rightRelated = attributedRelated.get(right) || new Map<string, number>();
        rightRelated.set(left, (rightRelated.get(left) || 0) + 1); attributedRelated.set(right, rightRelated);
      }
    }
  }

  for (const entity of entityById.values()) {
    const expectedMentions = attributedMentions.get(entity.id) || 0;
    if (expectedMentions <= 0 || entity.state.mentions !== expectedMentions) return ownershipUnproven();
    const expectedBacklinks = attributedBacklinks.get(entity.id) || new Set<string>();
    const actualBacklinks = new Set<string>();
    for (const line of entity.state.appearsInLines) {
      const links = extractWikiLinks(line);
      if (links.length !== 1) return ownershipUnproven();
      actualBacklinks.add(links[0].target.toLowerCase());
    }
    if (actualBacklinks.size !== expectedBacklinks.size
      || [...actualBacklinks].some((basename) => !expectedBacklinks.has(basename))) return ownershipUnproven();
    const expectedRelated = attributedRelated.get(entity.id) || new Map<string, number>();
    const actualRelated = new Map<string, number>();
    for (const line of entity.state.relatedLines) {
      const links = extractWikiLinks(line);
      if (links.length !== 1) return ownershipUnproven();
      const related = entityByBasename.get(links[0].target.toLowerCase());
      if (!related || actualRelated.has(related.id)) return ownershipUnproven();
      actualRelated.set(related.id, parseLineWeight(line));
    }
    if (actualRelated.size > Math.min(40, expectedRelated.size)
      || [...actualRelated].some(([id, weight]) => expectedRelated.get(id) !== weight)) return ownershipUnproven();
  }

  const mentionDeltas = new Map<string, number>();
  const pairDeltas = new Map<string, number>();
  for (const source of sources) {
    for (const [id, count] of source.ledger) mentionDeltas.set(id, (mentionDeltas.get(id) || 0) + count);
    for (let i = 0; i < source.entityIds.length; i++) {
      for (let j = i + 1; j < source.entityIds.length; j++) {
        const key = [source.entityIds[i], source.entityIds[j]].sort().join('\0');
        pairDeltas.set(key, (pairDeltas.get(key) || 0) + 1);
      }
    }
  }

  const touched = new Map<string, { filePath: string; state: EntityNoteState }>();
  for (const [id, delta] of mentionDeltas) {
    const entity = entityById.get(id);
    if (!entity || !/^mentions:\s*\d+\s*$/m.test(entity.state.raw) || !Number.isSafeInteger(delta) || delta <= 0
      || !Number.isSafeInteger(entity.state.mentions) || entity.state.mentions < delta) return ownershipUnproven();
    if (entity.state.mentions !== attributedMentions.get(id)) return ownershipUnproven();
    const expectedSources = sources.filter((source) => source.ledger.has(id));
    if (expectedSources.some((source) => !entity.state.appearsInLines.some((line) => linkTargetMatches(line, source.basename)))) {
      return ownershipUnproven();
    }
    touched.set(id, { filePath: entity.filePath, state: cloneEntityState(entity.state) });
  }
  for (const [key, delta] of pairDeltas) {
    const [leftId, rightId] = key.split('\0');
    const left = touched.get(leftId);
    const right = touched.get(rightId);
    if (!left || !right) return ownershipUnproven();
    const leftWeight = relatedWeight(left.state.relatedLines, right.state.basename);
    const rightWeight = relatedWeight(right.state.relatedLines, left.state.basename);
    if (leftWeight !== rightWeight || (leftWeight > 0 && leftWeight < delta)) return ownershipUnproven();
  }

  const removedSourceNames = new Set(sources.map((source) => source.basename));
  for (const [id, delta] of mentionDeltas) {
    const state = touched.get(id)!.state;
    state.mentions -= delta;
    state.appearsInLines = state.appearsInLines.filter((line) =>
      ![...removedSourceNames].some((basename) => linkTargetMatches(line, basename)));
  }
  for (const [key, delta] of pairDeltas) {
    const [leftId, rightId] = key.split('\0');
    const left = touched.get(leftId)!.state;
    const right = touched.get(rightId)!.state;
    left.relatedLines = decrementRelated(left.relatedLines, right.basename, delta);
    right.relatedLines = decrementRelated(right.relatedLines, left.basename, delta);
  }
  for (const { state } of touched.values()) {
    if (state.mentions === 0 && (state.appearsInLines.length || state.relatedLines.length)) return ownershipUnproven();
    if (state.mentions > 0 && !state.appearsInLines.length) return ownershipUnproven();
  }

  const originals = new Map<string, string>();
  for (const source of sources) originals.set(source.filePath, readText(source.filePath)!);
  for (const { filePath } of touched.values()) originals.set(filePath, readText(filePath)!);
  try {
    for (const { filePath, state } of touched.values()) {
      if (state.mentions === 0) fs.rmSync(filePath);
      else fs.writeFileSync(filePath, serializeEntityState(state), 'utf8');
    }
    for (const source of sources) fs.rmSync(source.filePath);
  } catch (error) {
    for (const [filePath, content] of originals) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content, 'utf8');
    }
    throw error;
  }
  return { removed: true, removedDocs: sources.length };
}

function ownershipUnproven(): SessionContributionRemoval {
  return { removed: false, removedDocs: 0, reason: 'ownership-unproven' };
}

function isTargetConversationDoc(id: string, targetKeys: ReadonlySet<string>): boolean {
  const match = /^conversation(?:-turn)?:([^:]+):(.+\/[^/#]+)(?:#\d+)?$/.exec(id);
  return !!match && targetKeys.has(`${match[1]}:${match[2]}`);
}

function readText(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function parseStrictEntityLedger(body: string): Map<string, number> | null {
  const lines = nonEmptyLines(sectionBody(body, 'Entity Counts'));
  const ledger = new Map<string, number>();
  for (const line of lines) {
    const match = line.match(/^-\s*(\S+)\s*=\s*(\d+)\s*$/);
    const count = match ? Number(match[2]) : 0;
    if (!match || !Number.isSafeInteger(count) || count <= 0 || ledger.has(match[1])) return null;
    ledger.set(match[1], count);
  }
  return ledger;
}

function cloneEntityState(state: EntityNoteState): EntityNoteState {
  return { ...state, aliases: [...state.aliases], appearsInLines: [...state.appearsInLines], relatedLines: [...state.relatedLines] };
}

function relatedWeight(lines: readonly string[], basename: string): number {
  const line = lines.find((candidate) => linkTargetMatches(candidate, basename));
  return line ? parseLineWeight(line) : 0;
}

function decrementRelated(lines: string[], basename: string, delta: number): string[] {
  const next = relatedWeight(lines, basename) - delta;
  return lines.flatMap((line) => {
    if (!linkTargetMatches(line, basename)) return [line];
    return next > 0 ? [`- [[${basename}]]${next > 1 ? ` (${next})` : ''}`] : [];
  });
}

function serializeEntityState(state: EntityNoteState): string {
  let raw = state.raw.replace(/^mentions:\s*\d+\s*$/m, `mentions: ${state.mentions}`);
  raw = replaceSection(raw, 'Appears in', state.appearsInLines);
  raw = replaceSection(raw, 'Related', state.relatedLines);
  return raw;
}

function replaceSection(content: string, heading: string, lines: readonly string[]): string {
  const marker = new RegExp(`\n##\\s+${heading}\\s*\n`, 'i');
  const match = marker.exec(content);
  if (!match) return content;
  const restStart = match.index + match[0].length;
  const nextOffset = content.slice(restStart).search(/\n##\s+/);
  const end = nextOffset === -1 ? content.length : restStart + nextOffset;
  const replacement = lines.length ? `\n## ${heading}\n${lines.join('\n')}` : '';
  const suffix = content.slice(end);
  return content.slice(0, match.index) + replacement + suffix + (end === content.length && content.endsWith('\n') ? '\n' : '');
}

// ── Parsing (the source-of-truth read) ─────────────────────────────────────

interface RawNote {
  basename: string;
  fields: Record<string, string>;
  body: string;
}

function walkMarkdown(dir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...walkMarkdown(full));
    else if (e.isFile() && e.name.endsWith('.md')) files.push(full);
  }
  return files;
}

// A cheap signature (file count + newest mtime) to invalidate the parse cache
// when notes change on disk — including edits made directly in Obsidian.
function areaSignature(files: string[]): string {
  let newest = 0;
  for (const f of files) {
    try {
      const m = fs.statSync(f).mtimeMs;
      if (m > newest) newest = m;
    } catch {
      /* ignore */
    }
  }
  return `${files.length}:${newest}`;
}

/**
 * Parse the whole KG area back into an in-memory graph. Two passes: first read
 * every note and index it by basename (how links resolve), then reconstruct
 * nodes/docs/edges from frontmatter + `[[links]]`.
 */
export function parseVault(): KnowledgeGraph {
  const files = walkMarkdown(KNOWLEDGE_GRAPH_DIR);
  const signature = areaSignature(files);
  if (parseCache && parseCache.signature === signature && Date.now() - parseCache.at < PARSE_CACHE_MS) {
    return parseCache.graph;
  }

  const entityNotes: RawNote[] = [];
  const sourceNotes: RawNote[] = [];
  for (const file of files) {
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const { fields, body } = parseFrontmatter(raw);
    const note: RawNote = { basename: path.basename(file, '.md'), fields, body };
    if (fields.kg === 'entity') entityNotes.push(note);
    else if (fields.kg === 'source') sourceNotes.push(note);
  }

  // basename → resolved id, so a `[[link]]` (a note name) maps to an entity/doc.
  const entityIdByName = new Map<string, string>();
  const docIdByName = new Map<string, string>();
  for (const n of entityNotes) if (n.fields.id) entityIdByName.set(n.basename.toLowerCase(), n.fields.id);
  for (const n of sourceNotes) if (n.fields.id) docIdByName.set(n.basename.toLowerCase(), n.fields.id);

  const docs: Record<string, IndexedDoc> = {};
  for (const n of sourceNotes) {
    const id = n.fields.id;
    if (!id) continue;
    const kind = (DOC_KINDS as readonly string[]).includes(n.fields.kind) ? (n.fields.kind as DocKind) : 'document';
    const snippet = n.body.split(/\n##\s+/)[0].trim();
    docs[id] = {
      id,
      kind,
      title: n.fields.title || n.basename,
      snippet,
      project: n.fields.project || undefined,
      path: n.fields.path || undefined,
      author: n.fields.author || undefined,
      url: n.fields.url || undefined,
      timestamp: n.fields.timestamp ? Number(n.fields.timestamp) : undefined,
    };
  }

  const nodes: Record<string, EntityNode> = {};
  const edgeMap = new Map<string, GraphEdge>();
  const addEdge = (from: string, to: string, rel: GraphEdge['rel'], weight: number) => {
    if (from === to) return;
    const [a, b] = rel === 'appears-in' ? [from, to] : [from, to].sort();
    const key = `${a}|${b}|${rel}`;
    const existing = edgeMap.get(key);
    if (existing) existing.weight = Math.max(existing.weight, weight);
    else edgeMap.set(key, { from: a, to: b, rel, weight });
  };

  for (const n of entityNotes) {
    const id = n.fields.id;
    if (!id) continue;
    const type = normalizeEntityType(n.fields.type || 'concept');
    const summary = n.body.split(/\n##\s+/)[0].trim();

    // "## Appears in" links point at source notes → collect this entity's docIds.
    const docIds = new Set<string>();
    for (const link of extractWikiLinks(sectionBody(n.body, 'Appears in'))) {
      const docId = docIdByName.get(link.target.toLowerCase());
      if (docId) docIds.add(docId);
    }

    nodes[id] = {
      id,
      type,
      name: n.fields.name || n.basename,
      aliases: parseArrayField(n.fields.aliases),
      mentions: n.fields.mentions ? Number(n.fields.mentions) : 0,
      docIds: [...docIds],
      summary: summary || undefined,
    };
  }

  // Second entity pass for edges (needs all node ids resolved first). Also fold
  // in entity links declared on source notes' "## Entities" section, so a link
  // added in either direction is honoured.
  for (const n of entityNotes) {
    const id = n.fields.id;
    if (!id || !nodes[id]) continue;
    for (const link of extractWikiLinks(sectionBody(n.body, 'Related'))) {
      const otherId = entityIdByName.get(link.target.toLowerCase());
      if (otherId && nodes[otherId]) addEdge(id, otherId, 'related', link.weight);
    }
  }
  for (const n of sourceNotes) {
    const docId = n.fields.id;
    if (!docId || !docs[docId]) continue;
    for (const link of extractWikiLinks(sectionBody(n.body, 'Entities'))) {
      const entityId = entityIdByName.get(link.target.toLowerCase());
      if (entityId && nodes[entityId]) {
        addEdge(entityId, docId, 'appears-in', 1);
        if (!nodes[entityId].docIds.includes(docId)) nodes[entityId].docIds.push(docId);
      }
    }
  }
  // Materialise appears-in edges for docIds discovered from entity notes too.
  for (const node of Object.values(nodes)) {
    for (const docId of node.docIds) if (docs[docId]) addEdge(node.id, docId, 'appears-in', 1);
  }

  const graph: KnowledgeGraph = {
    version: 1,
    builtAt: newestBuiltAt(files),
    docs,
    nodes,
    edges: [...edgeMap.values()],
    stats: computeStats({ docs, nodes, edges: [...edgeMap.values()] }),
  };
  parseCache = { at: Date.now(), signature, graph };
  return graph;
}

function newestBuiltAt(files: string[]): number {
  let newest = 0;
  for (const f of files) {
    try {
      const m = fs.statSync(f).mtimeMs;
      if (m > newest) newest = m;
    } catch {
      /* ignore */
    }
  }
  return newest;
}

/** Invalidate the parse cache — call right after writing the vault. */
export function invalidateVaultCache(): void {
  parseCache = null;
}

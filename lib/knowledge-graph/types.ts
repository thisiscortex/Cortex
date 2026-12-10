/**
 * Knowledge Graph domain model.
 *
 * The graph turns three raw data sources — AI conversations, source code, and
 * git history — into a network of typed *entities* (technologies, features,
 * people, bugs, decisions…) linked to the *documents* that mention them and to
 * each other. Search then answers "what do we know about X" with aggregated
 * context instead of a flat list of keyword hits.
 *
 * Everything here is plain JSON so the whole graph can be persisted to a single
 * file (see store.ts) without pulling in a database dependency.
 */

// The kinds of raw material we index. Kept as a const tuple so both the runtime
// (validation, grouping) and the type system stay in sync.
export const DOC_KINDS = ['conversation', 'source_code', 'document', 'commit', 'pull_request'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

// Default categories the heuristic extractor recognises. LLM extraction may
// emit additional normalized types; the vault/parser/UI treat types as open.
export const DEFAULT_ENTITY_TYPES = [
  'technology',
  'feature',
  'component',
  'person',
  'bug',
  'decision',
  'api',
  'project',
  'file',
] as const;
export const ENTITY_TYPES = DEFAULT_ENTITY_TYPES;
export type EntityType = string;

/**
 * A single indexed unit of source material. Full text is kept only as a bounded
 * `snippet` so the persisted graph stays small; the original is always
 * reachable again through `id`/`path` if a caller needs it.
 */
export interface IndexedDoc {
  id: string; // stable, e.g. "conversation:<slug>/<sessionId>", "file:<abs>", "commit:<sha>"
  kind: DocKind;
  title: string;
  snippet: string; // bounded excerpt shown in search results
  project?: string; // owning project label/slug, when known
  path?: string; // absolute file path for source_code / document
  author?: string; // commit author or conversation contact
  url?: string; // PR/commit URL when available
  timestamp?: number; // epoch ms of the underlying artifact
}

/**
 * A resolved entity node. `id` is `${type}:${normalizedName}` so the same
 * concept discovered from different sources collapses onto one node.
 */
export interface EntityNode {
  id: string;
  type: EntityType;
  name: string; // canonical display name
  aliases: string[]; // other surface forms seen for this entity
  mentions: number; // total occurrences across all docs
  docIds: string[]; // documents that reference this entity
  summary?: string; // derived one-line description (see search.ts)
}

// A weighted, directed relationship between two entities. Undirected relations
// (co-occurrence, relatedness) are stored once with a canonical from<to order.
export interface GraphEdge {
  from: string; // entity id
  to: string; // entity id
  rel: 'co-occurs' | 'authored-by' | 'related' | 'appears-in';
  weight: number;
}

export interface GraphStats {
  docs: number;
  docsByKind: Record<string, number>;
  entities: number;
  entitiesByType: Record<string, number>;
  edges: number;
}

export interface KnowledgeGraph {
  version: number;
  builtAt: number;
  docs: Record<string, IndexedDoc>;
  nodes: Record<string, EntityNode>;
  edges: GraphEdge[];
  stats: GraphStats;
}

// One entity the extractor pulled from a document, before it is merged into the
// graph. `count` is how many times the surface form appeared in that one doc.
export interface ExtractedEntity {
  type: EntityType;
  name: string;
  count: number;
}

// A cross-reference from a matched entity to a document, with a short reason the
// document is relevant (its snippet, title, etc.).
export interface EntityReference {
  docId: string;
  kind: DocKind;
  title: string;
  snippet: string;
  path?: string;
  author?: string;
  url?: string;
  timestamp?: number;
}

// The rich, aggregated answer for one entity — the "not just a list of files"
// payload the architecture brief describes.
export interface EntityContext {
  id: string;
  type: EntityType;
  name: string;
  summary: string;
  mentions: number;
  conversations: EntityReference[];
  files: EntityReference[];
  commits: EntityReference[];
  documents: EntityReference[];
  people: string[]; // names of connected person entities
  bugs: string[]; // labels of connected bug entities
  decisions: string[]; // connected decision entities
  relatedEntities: Array<{ id: string; type: EntityType; name: string; weight: number }>;
}

export interface SearchResult {
  query: string;
  primary: EntityContext | null; // best-matching entity, fully expanded
  matches: Array<{ id: string; type: EntityType; name: string; mentions: number; score: number }>;
}

export interface ConversationSearchResult {
  query: string;
  // `project` is the conversation's folder, as named in the sidebar.
  matches: Array<EntityReference & { score: number; project?: string }>;
}

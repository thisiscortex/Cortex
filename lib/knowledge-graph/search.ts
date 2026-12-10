import {
  type EntityContext,
  type EntityNode,
  type EntityReference,
  type ConversationSearchResult,
  type IndexedDoc,
  type KnowledgeGraph,
  type SearchResult,
} from './types';
import { excerptAroundMatch } from '../search-highlight';

/**
 * Semantic-ish search over the parsed graph. It is intentionally not a keyword
 * grep: a query resolves to the best-matching *entity*, which is then expanded
 * into aggregated context — the conversations, files, commits, people, bugs,
 * decisions and related topics connected to it. (A vector backend could later
 * slot in behind scoreEntity without changing callers.)
 */

const MAX_MATCHES = 12;
const MAX_CONVERSATION_MATCHES = 25;
const MAX_REFS_PER_GROUP = 25;
const MAX_RELATED = 20;
const REF_SNIPPET_MAX = 240;

function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);
}

export function searchGraph(graph: KnowledgeGraph, query: string): SearchResult {
  const q = query.trim();
  if (!q) return { query, primary: null, matches: [] };

  const qLower = q.toLowerCase();
  const qTokens = new Set(tokenize(q));

  const scored = Object.values(graph.nodes)
    .map((node) => ({ node, score: scoreEntity(node, qLower, qTokens) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.node.mentions - a.node.mentions);

  const matches = scored.slice(0, MAX_MATCHES).map(({ node, score }) => ({
    id: node.id,
    type: node.type,
    name: node.name,
    mentions: node.mentions,
    score,
  }));

  const primary = scored.length ? expandEntity(graph, scored[0].node) : null;
  return { query: q, primary, matches };
}

export function searchConversationDocs(
  graph: KnowledgeGraph,
  query: string,
  isOpenable: (ref: EntityReference) => boolean = () => true,
): ConversationSearchResult {
  const q = query.trim();
  if (!q) return { query, matches: [] };

  const qLower = q.toLowerCase();
  const qTokens = new Set(tokenize(q));
  const bestBySession = new Map<string, { ref: ConversationSearchResult['matches'][number]; timestamp: number }>();

  for (const doc of Object.values(graph.docs)) {
    if (doc.kind !== 'conversation') continue;
    const score = scoreConversation(doc, qLower, qTokens);
    if (score <= 0) continue;

    const sessionKey = conversationSessionKey(doc.id);
    // Docs keep a longer excerpt than a row shows, so show the part that matched.
    const ref = { ...toRef(doc), snippet: excerptAroundMatch(doc.snippet, q, REF_SNIPPET_MAX), project: doc.project, score };
    if (!isOpenable(ref)) continue;
    const timestamp = doc.timestamp || 0;
    const existing = bestBySession.get(sessionKey);
    if (!existing || score > existing.ref.score || (score === existing.ref.score && timestamp > existing.timestamp)) {
      bestBySession.set(sessionKey, { ref, timestamp });
    }
  }

  // Resumed/forked/re-synced chats are separate sessions with identical text,
  // so they would render as the same row several times. Keep the newest copy.
  const bestByContent = new Map<string, { ref: ConversationSearchResult['matches'][number]; timestamp: number }>();
  for (const item of bestBySession.values()) {
    const contentKey = [item.ref.title, item.ref.project || '', item.ref.snippet].join('\u0000');
    const existing = bestByContent.get(contentKey);
    if (!existing || item.ref.score > existing.ref.score || (item.ref.score === existing.ref.score && item.timestamp > existing.timestamp)) {
      bestByContent.set(contentKey, item);
    }
  }

  const matches = [...bestByContent.values()]
    .sort((a, b) => b.ref.score - a.ref.score || b.timestamp - a.timestamp)
    .slice(0, MAX_CONVERSATION_MATCHES)
    // Keep the best-scoring cut, then list it by last use, newest first.
    .sort((a, b) => b.timestamp - a.timestamp)
    .map((item) => item.ref);

  return { query: q, matches };
}

function scoreEntity(node: EntityNode, qLower: string, qTokens: Set<string>): number {
  const nameLower = node.name.toLowerCase();
  let score = 0;
  if (nameLower === qLower) score += 100;
  else if (nameLower.includes(qLower) || qLower.includes(nameLower)) score += 40;
  for (const alias of node.aliases) {
    const a = alias.toLowerCase();
    if (a === qLower) score += 60;
    else if (a.includes(qLower)) score += 20;
  }
  // Token overlap between the query and the entity's name/aliases.
  const nameTokens = new Set([...tokenize(node.name), ...node.aliases.flatMap(tokenize)]);
  for (const t of qTokens) if (nameTokens.has(t)) score += 12;
  // Prefer well-attested entities and, slightly, canonical technologies.
  if (score > 0) {
    score += Math.min(node.mentions, 20) * 0.5;
    if (node.type === 'technology') score += 3;
  }
  return score;
}

function scoreConversation(doc: IndexedDoc, qLower: string, qTokens: Set<string>): number {
  const titleLower = doc.title.toLowerCase();
  const snippetLower = doc.snippet.toLowerCase();
  const projectLower = (doc.project || '').toLowerCase();
  let score = 0;

  if (titleLower === qLower) score += 100;
  else if (titleLower.includes(qLower)) score += 45;
  if (snippetLower.includes(qLower)) score += 28;
  if (projectLower.includes(qLower)) score += 18;

  const titleTokens = new Set(tokenize(doc.title));
  const snippetTokens = new Set(tokenize(doc.snippet));
  const projectTokens = new Set(tokenize(doc.project || ''));
  for (const token of qTokens) {
    if (titleTokens.has(token)) score += 10;
    if (projectTokens.has(token)) score += 6;
    if (snippetTokens.has(token)) score += 3;
  }

  return score;
}

function conversationSessionKey(docId: string): string {
  const m = docId.match(/^conversation(?:-turn)?:[^:]+:(.+\/[^/#]+)/);
  return m ? m[1] : docId;
}

function expandEntity(graph: KnowledgeGraph, node: EntityNode): EntityContext {
  const docs = node.docIds.map((id) => graph.docs[id]).filter(Boolean) as IndexedDoc[];
  const group = (kinds: IndexedDoc['kind'][]) =>
    docs
      .filter((d) => kinds.includes(d.kind))
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, MAX_REFS_PER_GROUP)
      .map(toRef);

  const conversations = group(['conversation']);
  const files = group(['source_code']);
  const documents = group(['document']);
  const commits = group(['commit', 'pull_request']);

  // Walk edges to find connected entities, then classify neighbours by *type*
  // (people/bugs/decisions) rather than by edge kind.
  const neighbours = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.rel === 'appears-in') continue;
    if (edge.from === node.id) bumpNeighbour(neighbours, edge.to, edge.weight);
    else if (edge.to === node.id) bumpNeighbour(neighbours, edge.from, edge.weight);
  }
  const related = [...neighbours.entries()]
    .map(([id, weight]) => ({ node: graph.nodes[id], weight }))
    .filter((r) => r.node)
    .sort((a, b) => b.weight - a.weight);

  const relatedEntities = related.slice(0, MAX_RELATED).map((r) => ({
    id: r.node.id,
    type: r.node.type,
    name: r.node.name,
    weight: r.weight,
  }));
  const people = related.filter((r) => r.node.type === 'person').map((r) => r.node.name);
  const bugs = related.filter((r) => r.node.type === 'bug').map((r) => r.node.name);
  const decisions = related.filter((r) => r.node.type === 'decision').map((r) => r.node.name);

  return {
    id: node.id,
    type: node.type,
    name: node.name,
    summary: node.summary || deriveSummary(node, conversations.length, files.length, commits.length),
    mentions: node.mentions,
    conversations,
    files,
    commits,
    documents,
    people,
    bugs,
    decisions,
    relatedEntities,
  };
}

function bumpNeighbour(map: Map<string, number>, id: string, weight: number) {
  map.set(id, (map.get(id) || 0) + weight);
}

function toRef(doc: IndexedDoc): EntityReference {
  return {
    docId: doc.id,
    kind: doc.kind,
    title: doc.title,
    snippet: doc.snippet.slice(0, REF_SNIPPET_MAX),
    path: doc.path,
    author: doc.author,
    url: doc.url,
    timestamp: doc.timestamp,
  };
}

function deriveSummary(node: EntityNode, conversations: number, files: number, commits: number): string {
  const parts: string[] = [];
  if (conversations) parts.push(`${conversations} conversation${conversations === 1 ? '' : 's'}`);
  if (files) parts.push(`${files} file${files === 1 ? '' : 's'}`);
  if (commits) parts.push(`${commits} commit${commits === 1 ? '' : 's'}`);
  const where = parts.length ? ` — appears in ${parts.join(', ')}` : '';
  return `${node.name} is a ${node.type}${where}.`;
}

import {
  type EntityNode,
  type ExtractedEntity,
  type GraphEdge,
  type IndexedDoc,
  type KnowledgeGraph,
} from './types';
import { computeStats } from './vault';

/**
 * The Knowledge Graph Builder: fold per-document extractions into a network of
 * deduped entity nodes plus weighted co-occurrence edges. Pure and in-memory —
 * the result is handed to the vault writer, which is what actually persists it.
 */

const MAX_NODES = 6000;
const MAX_EDGES = 20000;

// Slugify only for the node id; the human-readable name is preserved on the node.
function slugifyName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'x';
}

export function normalizeEntityType(type: string): string {
  return slugifyName(type);
}

// Exported so index.ts's incremental upsert paths can compute the same ids
// buildGraph derives here, without duplicating the slugify rule.
export function entityId(type: string, name: string): string {
  return `${normalizeEntityType(type)}:${slugifyName(name)}`;
}

export type ExtractFn = (doc: IndexedDoc) => ExtractedEntity[];

export function buildGraph(
  docs: IndexedDoc[],
  extract: ExtractFn,
  onExtract?: (doc: IndexedDoc, entities: ExtractedEntity[]) => void,
): KnowledgeGraph {
  const nodes: Record<string, EntityNode> = {};
  const docMap: Record<string, IndexedDoc> = {};
  const edgeMap = new Map<string, GraphEdge>();

  for (const doc of docs) {
    docMap[doc.id] = doc;
    const entities = extract(doc);
    onExtract?.(doc, entities);
    const idsInDoc: string[] = [];

    for (const entity of entities) {
      const id = entityId(entity.type, entity.name);
      const type = normalizeEntityType(entity.type);
      let node = nodes[id];
      if (!node) {
        node = { id, type, name: entity.name, aliases: [], mentions: 0, docIds: [] };
        nodes[id] = node;
      }
      node.mentions += entity.count;
      // Track alternate surface forms so search can match them later.
      if (entity.name !== node.name && !node.aliases.includes(entity.name)) node.aliases.push(entity.name);
      if (!node.docIds.includes(doc.id)) node.docIds.push(doc.id);
      idsInDoc.push(id);
    }

    // Co-occurrence: every distinct pair of entities in the same document gets a
    // weighted "related" link. Bounded because entities-per-doc is capped.
    const unique = [...new Set(idsInDoc)];
    for (let i = 0; i < unique.length; i++) {
      for (let j = i + 1; j < unique.length; j++) {
        addEdge(edgeMap, unique[i], unique[j], 'co-occurs');
      }
    }
  }

  const graph = capGraph({ nodes, docs: docMap, edges: [...edgeMap.values()] });
  return {
    version: 1,
    builtAt: Date.now(),
    docs: graph.docs,
    nodes: graph.nodes,
    edges: graph.edges,
    stats: computeStats(graph),
  };
}

function addEdge(edgeMap: Map<string, GraphEdge>, from: string, to: string, rel: GraphEdge['rel']) {
  if (from === to) return;
  const [a, b] = [from, to].sort();
  const key = `${a}|${b}|${rel}`;
  const existing = edgeMap.get(key);
  if (existing) existing.weight += 1;
  else edgeMap.set(key, { from: a, to: b, rel, weight: 1 });
}

/**
 * Keep the persisted graph bounded. When over the node cap, keep the most-
 * mentioned entities (the signal) and drop the long tail; then drop any edge
 * whose endpoints didn't survive, and cap edges by weight.
 */
function capGraph(graph: { nodes: Record<string, EntityNode>; docs: Record<string, IndexedDoc>; edges: GraphEdge[] }) {
  let nodes = graph.nodes;
  if (Object.keys(nodes).length > MAX_NODES) {
    const kept = Object.values(nodes)
      .sort((a, b) => b.mentions - a.mentions || b.docIds.length - a.docIds.length)
      .slice(0, MAX_NODES);
    nodes = Object.fromEntries(kept.map((n) => [n.id, n]));
  }
  let edges = graph.edges.filter((e) => nodes[e.from] && nodes[e.to]);
  if (edges.length > MAX_EDGES) {
    edges = edges.sort((a, b) => b.weight - a.weight).slice(0, MAX_EDGES);
  }
  return { nodes, docs: graph.docs, edges };
}

export interface ContributionDiff {
  deltas: Map<string, number>; // signed mention delta to apply per entity id
  freshLedger: Map<string, number>; // becomes the doc's new "## Entity Counts"
}

/**
 * Compute the signed per-entity mention delta between what a doc previously
 * contributed (its stored "## Entity Counts" ledger — see vault.ts's
 * readDocEntityLedger) and a fresh extraction. Used only by the mutable
 * whole-conversation LLM-sync doc, which can be re-synced repeatedly on the
 * same doc id — this is what lets a re-sync correct `mentions` instead of
 * double-adding the same evidence every time the user clicks the button.
 * Immutable per-turn docs never call this: they're extracted exactly once,
 * so their whole extraction is always a pure addition (no prior contribution
 * to subtract).
 */
export function diffContribution(previous: Map<string, number>, fresh: ExtractedEntity[]): ContributionDiff {
  const freshLedger = new Map<string, number>();
  for (const e of fresh) {
    const id = entityId(e.type, e.name);
    freshLedger.set(id, (freshLedger.get(id) || 0) + e.count);
  }
  const deltas = new Map<string, number>();
  for (const [id, count] of freshLedger) deltas.set(id, count - (previous.get(id) || 0));
  for (const [id, prevCount] of previous) if (!freshLedger.has(id)) deltas.set(id, -prevCount);
  return { deltas, freshLedger };
}

export function diffContributionPairs(
  previousIds: Iterable<string>,
  currentIds: Iterable<string>,
): Array<{ ids: [string, string]; delta: number }> {
  const pairs = new Map<string, { ids: [string, string]; delta: number }>();
  const add = (values: Iterable<string>, delta: number) => {
    const ids = [...values];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const pair = [ids[i], ids[j]].sort() as [string, string];
        const key = pair.join('\0');
        const existing = pairs.get(key);
        pairs.set(key, { ids: pair, delta: (existing?.delta || 0) + delta });
      }
    }
  };
  add(previousIds, -1);
  add(currentIds, 1);
  return [...pairs.values()].filter(({ delta }) => delta !== 0);
}

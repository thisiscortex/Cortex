import type { EntityType, KnowledgeGraph } from './types';

/**
 * The bounded node/edge projection the in-app force-directed view renders, and
 * the summary enrichment every persisted graph gets first.
 *
 * Kept out of ./index.ts so ./conversation-graph.ts can reuse both without
 * importing the orchestration module that imports it back.
 */

export interface GraphViewNode {
  id: string;
  name: string;
  type: EntityType;
  mentions: number;
}
export interface GraphViewEdge {
  source: string;
  target: string;
  weight: number;
}
export interface GraphView {
  nodes: GraphViewNode[];
  edges: GraphViewEdge[];
}

const DEFAULT_GRAPH_LIMIT = 200;
const MAX_GRAPH_LIMIT = 800;
// A hub entity (e.g. a widely-used technology) can have hundreds of direct
// neighbours — rendering all of them turns the ego network into an unreadable
// hairball, so keep only the most strongly-connected ones.
const MAX_EGO_NEIGHBORS = 60;
// Even with correctly scoped co-occurrence, a busy graph can carry thousands of
// weight-1 pairs that render as a solid wash and hide the structure. Keep the
// strongest links — weight is how many separate times the pair was discussed
// together, so this drops incidental pairings before meaningful ones.
const MAX_VIEW_EDGES = 600;

export interface GraphViewOptions {
  // When set, return only this entity plus its direct neighbours (an "ego
  // network") instead of the whole-graph overview — cheap to render and the
  // most useful view once the user has picked a specific concept.
  focus?: string;
  limit?: number;
}

/**
 * Pure projection of an in-memory KnowledgeGraph into the bounded node/edge
 * list the force-directed view renders. Shared by getGraphView (which parses
 * the shared vault) and the per-conversation build (which already has the
 * freshly built graph in memory, so re-parsing would be wasteful).
 */
export function graphToView(graph: KnowledgeGraph, options: GraphViewOptions = {}): GraphView {
  let nodeIds: Set<string>;

  if (options.focus && graph.nodes[options.focus]) {
    const neighborWeight = new Map<string, number>();
    for (const edge of graph.edges) {
      if (edge.rel === 'appears-in') continue;
      if (edge.from === options.focus) neighborWeight.set(edge.to, Math.max(neighborWeight.get(edge.to) || 0, edge.weight));
      else if (edge.to === options.focus) neighborWeight.set(edge.from, Math.max(neighborWeight.get(edge.from) || 0, edge.weight));
    }
    const topNeighbors = [...neighborWeight.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_EGO_NEIGHBORS)
      .map(([id]) => id);
    nodeIds = new Set([options.focus, ...topNeighbors]);
  } else {
    const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_GRAPH_LIMIT, MAX_GRAPH_LIMIT));
    nodeIds = new Set(
      Object.values(graph.nodes)
        .sort((a, b) => b.mentions - a.mentions)
        .slice(0, limit)
        .map((n) => n.id),
    );
  }

  const nodes: GraphViewNode[] = [...nodeIds]
    .map((id) => graph.nodes[id])
    .filter((n): n is KnowledgeGraph['nodes'][string] => !!n)
    .map((n) => ({ id: n.id, name: n.name, type: n.type, mentions: n.mentions }));

  // Rank by weight (how many separate segments discussed the pair), breaking
  // ties by how prominent the two entities are — otherwise a graph where every
  // pair co-occurred exactly once would be truncated in arbitrary order.
  const prominence = (edge: KnowledgeGraph['edges'][number]) =>
    (graph.nodes[edge.from]?.mentions || 0) + (graph.nodes[edge.to]?.mentions || 0);
  const edges: GraphViewEdge[] = graph.edges
    .filter((e) => e.rel !== 'appears-in' && nodeIds.has(e.from) && nodeIds.has(e.to))
    .sort((a, b) => b.weight - a.weight || prominence(b) - prominence(a))
    .slice(0, MAX_VIEW_EDGES)
    .map((e) => ({ source: e.from, target: e.to, weight: e.weight }));

  return { nodes, edges };
}

// Give every node a human summary before it is written, so the persisted notes
// (and Obsidian) show something meaningful instead of a bare "(type)".
export function enrichSummaries(graph: KnowledgeGraph): void {
  for (const node of Object.values(graph.nodes)) {
    const counts = { conversation: 0, source_code: 0, commit: 0, pull_request: 0, document: 0 } as Record<string, number>;
    for (const id of node.docIds) {
      const doc = graph.docs[id];
      if (doc) counts[doc.kind] = (counts[doc.kind] || 0) + 1;
    }
    const parts: string[] = [];
    if (counts.conversation) parts.push(`${counts.conversation} conversation${counts.conversation === 1 ? '' : 's'}`);
    if (counts.source_code) parts.push(`${counts.source_code} file${counts.source_code === 1 ? '' : 's'}`);
    if (counts.commit + counts.pull_request) parts.push(`${counts.commit + counts.pull_request} commit${counts.commit + counts.pull_request === 1 ? '' : 's'}`);
    if (counts.document) parts.push(`${counts.document} document${counts.document === 1 ? '' : 's'}`);
    node.summary = parts.length
      ? `${node.name} is a ${node.type} — appears in ${parts.join(', ')}.`
      : `${node.name} is a ${node.type}.`;
  }
}

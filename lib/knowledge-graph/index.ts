import { getEngine, normalizeEngineKind } from '../engines';
import type { EngineKind } from '../engines/types';
import { OBSIDIAN_VAULT_DIR } from '../paths';
import { buildGraph, diffContribution, diffContributionPairs, entityId, type ExtractFn } from './builder';
import {
  buildConversationGraph,
  refreshConversationGraphInBackground,
  type ConversationGraphResult,
  type ConversationGraphTarget,
} from './conversation-graph';
import { extractHeuristic, extractKnowledgeWithProviderLlm, extractWithLlm } from './extractor';
import { buildConversationDoc, buildTurnDoc, indexAll, type IndexOptions } from './indexer';
import { withGraphLock } from './lock';
import { searchConversationDocs, searchGraph } from './search';
import type { ConversationSearchResult, ExtractedEntity, GraphStats, IndexedDoc, KnowledgeGraph, SearchResult } from './types';
import { isChatLockSessionProtected } from '@/lib/chat-lock/filter';
import { readProviderDisplayNames } from '@/lib/display-names';
import { readSessionCatalog } from '@/lib/session-catalog/service';
import { conversationFolderLabel, conversationTitle, parseConversationDocId } from './conversation-folder';
import { DEFAULT_CLAUDE_SESSION_TITLE } from '@/lib/sessions';
import { enrichSummaries, graphToView, type GraphView, type GraphViewOptions } from './view';
import {
  docExists,
  entityTypeFromId,
  invalidateVaultCache,
  parseVault,
  readDocContributionStatus,
  removeSessionContributionsFromVault,
  readDocEntityLedger,
  resolveEntityNoteName,
  type SessionContributionRemoval,
  upsertEntityNote,
  upsertSourceNote,
  writeGraphToVault,
} from './vault';

/**
 * Orchestration for the four-layer pipeline:
 *   index sources → extract entities → build graph → write vault (source of truth)
 * and the read side (parse vault → search). Callers (API routes) use only this
 * module.
 */

// Re-exported so callers keep importing the graph view and the per-conversation
// graph from this one module, even though both now live in their own files.
export { graphToView, type GraphView, type GraphViewEdge, type GraphViewNode, type GraphViewOptions } from './view';
export {
  buildConversationGraph,
  conversationVaultDir,
  readConversationGraphCache,
  refreshConversationGraphInBackground,
  type ConversationGraphResult,
  type ConversationGraphTarget,
} from './conversation-graph';

export interface RebuildOptions extends IndexOptions {
  useLlm?: boolean;
}

// LLM extraction is opt-in and bounded: it enriches only the richest documents
// (conversations first) with limited concurrency, and every other doc — plus any
// LLM failure — falls back to the deterministic heuristic.
const MAX_LLM_DOCS = 24;
const LLM_CONCURRENCY = 4;

export interface GraphStatus {
  builtAt: number;
  vaultDir: string; // the Obsidian vault root (contains .obsidian/), not the Knowledge Graph subfolder
  stats: GraphStats;
}

export async function rebuildGraph(options: RebuildOptions = {}): Promise<GraphStatus> {
  const docs = indexAll(options);

  let llmByDoc: Map<string, ExtractedEntity[]> | null = null;
  if (options.useLlm) llmByDoc = await runLlmExtraction(docs);

  const extract: ExtractFn = (doc) => llmByDoc?.get(doc.id) ?? extractHeuristic(doc);
  const entityCountsByDoc = new Map<string, Map<string, number>>();
  const graph = buildGraph(docs, extract, (doc, entities) => {
    const counts = new Map<string, number>();
    for (const entity of entities) {
      const id = entityId(entity.type, entity.name);
      counts.set(id, (counts.get(id) || 0) + entity.count);
    }
    entityCountsByDoc.set(doc.id, counts);
  });
  for (const [docId, counts] of entityCountsByDoc) {
    for (const id of counts.keys()) {
      if (!graph.nodes[id]?.docIds.includes(docId)) counts.delete(id);
    }
  }
  enrichSummaries(graph);

  await withGraphLock(async () => {
    writeGraphToVault(graph, undefined, entityCountsByDoc);
    invalidateVaultCache();
  });

  return { builtAt: graph.builtAt, vaultDir: OBSIDIAN_VAULT_DIR, stats: graph.stats };
}

// ── Incremental updates (auto per-turn heuristic + manual per-conversation
// LLM sync) — see the plan's "Architecture" section for the full design. Both
// paths funnel through upsertDocContribution, which touches only the notes
// one document's entities actually affect, never the whole vault. ──────────

export interface RecordChatTurnParams {
  providerKind: EngineKind;
  slug: string;
  sessionId: string;
  label: string;
  mtime: number;
}

/**
 * Fire-and-forget hook target (called from lib/goal-loop.ts right after a
 * turn completes): extract heuristically from just that turn and fold it
 * into the vault without a full rebuild. Idempotent per turn — the turn-doc
 * id is immutable and checked for existence before extracting, so a caller
 * that fires this twice for the same turn is a safe no-op the second time.
 */
export async function recordChatTurn(params: RecordChatTurnParams): Promise<void> {
  const engine = getEngine(params.providerKind);
  let conversation;
  try {
    conversation = engine.readSession(params.slug, params.sessionId);
  } catch {
    return; // transcript not readable (yet, or ever) — nothing to record
  }
  const built = buildTurnDoc(params.providerKind, params.slug, params.label, params.sessionId, params.mtime, conversation);
  if (!built) return;
  const { doc } = built;

  await withGraphLock(async () => {
    if (docExists(doc.id, doc.kind)) return; // already processed this turn
    const entities = extractHeuristic(doc);
    upsertDocContribution(doc, entities, new Map(), true);
    invalidateVaultCache();
  });

  // Keep this conversation's own standalone graph current too, so opening it
  // is a cache read rather than a fresh extraction. No-op unless the user has
  // already built that graph at least once.
  refreshConversationGraphInBackground(params);
}

export interface SyncConversationParams {
  providerKind: EngineKind;
  slug: string;
  sessionId: string;
  label: string;
  mtime: number;
}

/**
 * Manual "Sync via LLM" button target: re-extract the WHOLE conversation via
 * the CLI matching its own provider, then upsert it against the doc's own
 * "## Entity Counts" ledger (see builder.ts's diffContribution) — since the
 * user may click this repeatedly on the same conversation, a naive additive
 * upsert would inflate mentions on every re-sync; the ledger diff corrects
 * for that instead.
 */
export async function syncConversationWithLlm(params: SyncConversationParams): Promise<{ entityCount: number }> {
  const engine = getEngine(params.providerKind);
  const conversation = engine.readSession(params.slug, params.sessionId);
  const doc = buildConversationDoc(params.providerKind, params.slug, params.label, params.sessionId, params.mtime, conversation);
  if (!doc) {
    throw Object.assign(new Error('Conversation has no content to sync'), { status: 400 });
  }

  if (readDocContributionStatus(doc.id, doc.kind) === 'unattributed') {
    await rebuildGraph({ useLlm: false });
  }

  const extraction = await extractKnowledgeWithProviderLlm(doc, params.providerKind);
  if (!extraction || (!extraction.entities.length && !extraction.summaryMarkdown)) {
    throw Object.assign(new Error(`${params.providerKind} extraction failed or returned no knowledge data`), { status: 502 });
  }

  return withGraphLock(async () => {
    const previousLedger = readDocEntityLedger(doc.id, doc.kind);
    const entityCount = upsertDocContribution(doc, extraction.entities, previousLedger, true, extraction.summaryMarkdown);
    invalidateVaultCache();
    return { entityCount };
  });
}

export interface BuildConversationVaultParams extends ConversationGraphTarget {
  /** Re-extract even when the cache already covers this transcript. */
  force?: boolean;
  /** Answer from the cache immediately, refreshing behind the response. */
  allowStale?: boolean;
}

export interface RemoveSessionContributionTarget {
  providerKind: EngineKind;
  slug: string;
  sessionId: string;
}

export async function removeSessionContributions(
  targets: readonly RemoveSessionContributionTarget[],
): Promise<SessionContributionRemoval> {
  return withGraphLock(async () => {
    const result = removeSessionContributionsFromVault(targets);
    if (result.removed && result.removedDocs) invalidateVaultCache();
    return result;
  });
}

/**
 * Per-conversation "Build graph" button target: produce ONE conversation's
 * standalone Obsidian vault — completely separate from the shared Knowledge
 * Graph vault that syncConversationWithLlm folds into.
 *
 * The work itself (cache lookup, extractor choice, background refresh) lives in
 * ./conversation-graph.ts; this is the thin orchestration entry point API
 * routes call. Returns the vault root (containing `.obsidian/`) so the caller
 * can open it directly in Obsidian, plus the graph view for the in-app popup.
 */
export function buildConversationVault(
  params: BuildConversationVaultParams,
): Promise<ConversationGraphResult> {
  const { force, allowStale, ...target } = params;
  return buildConversationGraph(target, { force, allowStale });
}

/**
 * Upsert one document's contribution into the vault: resolve every touched
 * entity's note basename, write each entity's mention delta plus its
 * co-occurrence links with the doc's other current entities, then write the
 * doc's own source note (its "## Entities" list always reflects exactly what
 * `entities` currently contains, not a delta). Always writes the doc note —
 * even with zero entities — so recordChatTurn's docExists idempotency check
 * has something to find on the next turn.
 *
 * `previousLedger` is empty for the immutable turn-doc path (every delta is
 * then a pure addition); the mutable LLM-sync doc passes its real prior
 * ledger so a re-sync corrects mentions instead of double-adding them.
 */
function upsertDocContribution(
  doc: IndexedDoc,
  entities: ExtractedEntity[],
  previousLedger: Map<string, number>,
  writeLedger: boolean,
  sourceMarkdown?: string,
): number {
  const { deltas, freshLedger } = diffContribution(previousLedger, entities);

  const nameById = new Map<string, string>();
  for (const e of entities) nameById.set(entityId(e.type, e.name), e.name);

  // Resolve (or mint) every touched entity's basename up front so entities
  // can link to each other and to the doc note in one write pass per note.
  const basenameById = new Map<string, string>();
  for (const id of deltas.keys()) {
    const type = entityTypeFromId(id);
    const name = nameById.get(id) || id;
    basenameById.set(id, resolveEntityNoteName(id, type, name));
  }

  // The doc note links only to entities it CURRENTLY mentions, not ones whose
  // contribution just dropped to zero.
  const currentIds = [...freshLedger.keys()];
  const currentEntityLinks = currentIds.map((id) => basenameById.get(id)!);
  const docBasename = upsertSourceNote(doc, currentEntityLinks, writeLedger ? freshLedger : undefined, sourceMarkdown);

  // Apply only the pair delta between the prior and current ledgers. Re-syncing
  // an unchanged document is a no-op; removed pairs decrement their old weight.
  const relatedByEntity = new Map<string, Array<{ basename: string; weightDelta: number }>>();
  const addRelated = (fromId: string, toBasename: string, weightDelta: number) => {
    const list = relatedByEntity.get(fromId) || [];
    list.push({ basename: toBasename, weightDelta });
    relatedByEntity.set(fromId, list);
  };
  for (const { ids: [a, b], delta } of diffContributionPairs(previousLedger.keys(), currentIds)) {
    addRelated(a, basenameById.get(b)!, delta);
    addRelated(b, basenameById.get(a)!, delta);
  }

  for (const [id, delta] of deltas) {
    const type = entityTypeFromId(id);
    const name = nameById.get(id) || id;
    upsertEntityNote({
      id,
      type,
      name,
      mentionDelta: delta,
      appearsInLink: freshLedger.has(id) ? docBasename : undefined,
      removeAppearsInLink: previousLedger.has(id) && !freshLedger.has(id) ? docBasename : undefined,
      relatedLinks: relatedByEntity.get(id) || [],
    });
  }

  return freshLedger.size;
}

export function search(query: string): SearchResult {
  return searchGraph(withoutLockedConversationContributions(parseVault()), query);
}

export function searchConversations(query: string): ConversationSearchResult {
  const result = searchConversationDocs(withoutLockedConversationContributions(parseVault()), query, isOpenableConversationRef);
  return { ...result, matches: withLiveSidebarNames(result.matches) };
}

/**
 * A vault note keeps the folder label and conversation title from when it was
 * written. Results show what the sidebar shows today: renamed sessions and
 * folders, and the provider's current session title.
 */
function withLiveSidebarNames(matches: ConversationSearchResult['matches']): ConversationSearchResult['matches'] {
  const namesByProvider = new Map<string, LiveSidebarNames>();
  return matches.map((match) => {
    const identity = parseConversationDocId(match.docId);
    if (!identity) return match;
    let names = namesByProvider.get(identity.provider);
    if (!names) {
      names = liveSidebarNames(identity.provider);
      namesByProvider.set(identity.provider, names);
    }
    const key = `${identity.slug}\0${identity.sessionId}`;
    // The catalog skips some sessions (e.g. temporary folders) that the sidebar still lists.
    if (!names.sessionTitles.has(key)) addEngineNames(names, identity.provider);
    return {
      ...match,
      title: conversationTitle(identity.sessionId, match.title, names.sessionTitles.get(key), [DEFAULT_CLAUDE_SESSION_TITLE]),
      project: conversationFolderLabel(identity.slug, match.project, names.projectLabels.get(identity.slug)),
    };
  });
}

interface LiveSidebarNames {
  projectLabels: Map<string, string>;
  /** Keyed by `${slug}\0${sessionId}`. */
  sessionTitles: Map<string, string>;
  engineRead: boolean;
}

/** Same precedence as the sidebar: the user's rename, then the catalog's label/title. */
function liveSidebarNames(providerKind: string): LiveSidebarNames {
  const names: LiveSidebarNames = { projectLabels: new Map(), sessionTitles: new Map(), engineRead: false };
  const provider = normalizeEngineKind(providerKind);
  if (!provider) return names;
  try {
    for (const row of readSessionCatalog(provider)?.rows ?? []) {
      names.projectLabels.set(row.slug, row.projectLabel);
      names.sessionTitles.set(`${row.slug}\0${row.sessionId}`, row.title);
    }
    const renames = readProviderDisplayNames(provider);
    for (const [slug, name] of Object.entries(renames.projects)) names.projectLabels.set(slug, name);
    // Keys are `${slug}\0${sessionId}`, the same shape as above.
    for (const [key, name] of Object.entries(renames.sessions)) names.sessionTitles.set(key, name);
  } catch {
    // A live name must never fail the search; the stored names still apply.
  }
  return names;
}

/** The engine listing the sidebar renders, read once per provider and only for what the catalog lacks. */
function addEngineNames(names: LiveSidebarNames, providerKind: string): void {
  if (names.engineRead) return;
  names.engineRead = true;
  const provider = normalizeEngineKind(providerKind);
  if (!provider) return;
  try {
    for (const project of getEngine(provider).listProjects()) {
      if (!names.projectLabels.has(project.slug)) names.projectLabels.set(project.slug, project.label);
      for (const session of project.sessions) {
        const key = `${project.slug}\0${session.sessionId}`;
        if (!names.sessionTitles.has(key)) names.sessionTitles.set(key, session.title);
      }
    }
  } catch {
    // Same rule: never fail the search over a live name.
  }
}

function lockedConversationDoc(docId: string): boolean {
  const match = /^conversation(?:-turn)?:([^:]+):.+\/([^/#]+)(?:#\d+)?$/.exec(docId);
  const provider = normalizeEngineKind(match?.[1]);
  return !!provider && !!match?.[2] && isChatLockSessionProtected(provider, match[2]);
}

/** Conservative projection: an entity touched by a locked conversation is
 * hidden entirely, so its name/summary cannot leak even when other docs also
 * reference it. Provider/global vault bytes remain untouched. */
function withoutLockedConversationContributions(graph: KnowledgeGraph): KnowledgeGraph {
  const lockedDocs = new Set(Object.keys(graph.docs).filter(lockedConversationDoc));
  if (!lockedDocs.size) return graph;
  const docs = Object.fromEntries(Object.entries(graph.docs).filter(([id]) => !lockedDocs.has(id)));
  const nodes = Object.fromEntries(Object.entries(graph.nodes).filter(([, node]) => !node.docIds.some((id) => lockedDocs.has(id))));
  const nodeIds = new Set(Object.keys(nodes));
  const edges = graph.edges.filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to));
  return { ...graph, docs, nodes, edges };
}

function isOpenableConversationRef(ref: { docId: string }): boolean {
  const m = ref.docId.match(/^conversation(?:-turn)?:([^:]+):(.+)\/([^/#]+)(?:#\d+)?$/);
  if (!m) return false;
  const [, providerKind, slug, sessionId] = m;
  const provider = normalizeEngineKind(providerKind);
  if (!provider || !slug || !sessionId) return false;
  try {
    getEngine(provider).readSession(slug, sessionId);
    return true;
  } catch {
    return false;
  }
}

export function getGraphStatus(): GraphStatus {
  const graph = parseVault();
  return { builtAt: graph.builtAt, vaultDir: OBSIDIAN_VAULT_DIR, stats: graph.stats };
}

// ── Graph view (for the in-app force-directed visualization) ───────────────

/**
 * A bounded node/edge list for the D3 force-directed view. Rendering the full
 * graph (thousands of nodes) in an SVG force simulation would be unusably
 * slow, so the overview keeps only the most-mentioned entities, while a
 * focused query returns that entity plus its top-weighted neighbours.
 */
export function getGraphView(options: GraphViewOptions = {}): GraphView {
  return graphToView(withoutLockedConversationContributions(parseVault()), options);
}

async function runLlmExtraction(docs: IndexedDoc[]): Promise<Map<string, ExtractedEntity[]>> {
  const priority = [...docs].sort((a, b) => kindRank(a.kind) - kindRank(b.kind)).slice(0, MAX_LLM_DOCS);
  const result = new Map<string, ExtractedEntity[]>();
  let cursor = 0;
  async function worker() {
    while (cursor < priority.length) {
      const doc = priority[cursor++];
      const entities = await extractWithLlm(doc);
      if (entities) result.set(doc.id, entities);
    }
  }
  await Promise.all(Array.from({ length: Math.min(LLM_CONCURRENCY, priority.length) }, worker));
  return result;
}

function kindRank(kind: IndexedDoc['kind']): number {
  return kind === 'conversation' ? 0 : kind === 'document' ? 1 : kind === 'source_code' ? 2 : 3;
}

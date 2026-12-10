import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { getEngine } from '../engines';
import type { EngineKind } from '../engines/types';
import type { ChatMessage, Conversation } from '../types';
import { CONVERSATION_VAULTS_DIR, OBSIDIAN_VAULT_DIR } from '../paths';
import { loadSettings, type ConversationGraphExtractor } from '../settings';
import { buildGraph } from './builder';
import { extractHeuristic, extractKnowledgeWithProviderLlm } from './extractor';
import { buildConversationDoc, SNIPPET_MAX } from './indexer';
import type { ExtractedEntity, IndexedDoc } from './types';
import { writeGraphToVault } from './vault';
import { enrichSummaries, graphToView, type GraphView } from './view';

/**
 * The per-conversation knowledge graph: one standalone Obsidian vault per
 * conversation, plus a cache so the UI never pays for extraction twice.
 *
 * Three things make this cheap:
 *  - a **cache** keyed by the transcript's fingerprint and the configured
 *    extractor. Clicking "Build graph" on an unchanged conversation reads the
 *    cached view off disk instead of spending a CLI call.
 *  - a **background refresh** fired after every completed turn (from
 *    recordChatTurn), so by the time the user opens the graph it is already
 *    current. Only conversations that were graphed at least once are
 *    refreshed — otherwise every session in the app would pay for extraction
 *    it may never look at.
 *  - **incremental sync**: a new message re-extracts only the messages added
 *    since the last sync and appends them to the segments already stored, so
 *    a turn costs one small extraction rather than a re-read of the whole
 *    transcript. A rewritten history (or an extractor change) falls back to a
 *    full re-extraction.
 *
 * Which extractor runs is the user's choice (Settings → Knowledge Graph):
 * `local` is the deterministic offline heuristic, `llm` re-reads the whole
 * transcript through the conversation's own provider CLI.
 */

const CACHE_FILE = '.conversation-graph.json';
// Bumped whenever the cached shape changes, so stale files are ignored rather
// than mis-parsed. v2 added incremental sync; v3 replaced the flat entity list
// with per-segment entities so co-occurrence stops spanning the whole transcript.
const CACHE_VERSION = 3;

// How many extraction passes one sync may spend. A normal turn adds one small
// chunk; only a long first build (or a long backlog) hits the cap, and what is
// left simply carries over to the next sync — progress is resumable, so this
// bounds cost without ever losing messages.
const MAX_CHUNKS_PER_SYNC = 4;

/**
 * Extraction budget for one chunk. Deliberately far above the extractor's
 * interactive default: this is a background job, and a cold provider CLI start
 * alone can eat most of that default — which showed up as syncs failing at
 * almost exactly the old 20s mark.
 */
const LLM_CHUNK_TIMEOUT_MS = 60_000;

export interface ConversationGraphTarget {
  providerKind: EngineKind;
  slug: string;
  sessionId: string;
  label: string;
  mtime: number;
}

export interface ConversationGraphResult {
  vaultDir: string;
  entityCount: number;
  graph: GraphView;
  /** True when the result came from the cache (no extraction ran). */
  cached: boolean;
  /** True when this cached result no longer matches the transcript (or the configured extractor). */
  stale: boolean;
  /**
   * True when a refresh is running behind this response, so the caller can ask
   * for the fresh graph and get it as soon as that refresh lands. A stale
   * result is NOT always syncing: mid-turn we deliberately wait (see serveStale).
   */
  syncing: boolean;
  builtAt: number;
  extractor: ConversationGraphExtractor;
}

/** One extracted stretch of the transcript: messages [from, to). */
interface CacheSegment {
  from: number;
  to: number;
  entities: ExtractedEntity[];
}

interface CacheFile {
  version: number;
  /**
   * Fingerprint of the messages actually folded into `entities` — NOT of the
   * whole transcript. The cache is current exactly when this equals the
   * fingerprint of every message in the conversation, which also makes a
   * partially-synced backlog correctly read as stale.
   */
  fingerprint: string;
  /** How many leading messages `segments` covers. */
  syncedMessages: number;
  /**
   * One entry per extracted segment of the transcript, in order. Kept split
   * rather than merged because a segment is the co-occurrence window: two
   * entities are related when they were discussed in the same stretch of the
   * conversation, not merely somewhere in it.
   */
  segments: CacheSegment[];
  extractor: ConversationGraphExtractor;
  builtAt: number;
  entityCount: number;
  graph: GraphView;
}

export interface BuildConversationGraphOptions {
  /**
   * Re-extract even when the cache is current — the "Rebuild" affordance for
   * when the user changed their mind rather than the transcript.
   */
  force?: boolean;
  extractor?: ConversationGraphExtractor;
  /**
   * Serve whatever is cached IMMEDIATELY, even when the transcript has moved
   * on, and refresh behind the response (`stale: true` says that happened).
   * This is what opening the graph should do: extraction takes tens of seconds
   * with the LLM extractor, and blocking the popup on it — including blocking
   * behind an already-running background refresh, which the per-conversation
   * queue would otherwise make a click wait for — is the slow path the user
   * sees. Ignored when nothing is cached yet (the first build must extract).
   */
  allowStale?: boolean;
}

/**
 * Build (or serve from cache) the standalone graph for one conversation.
 */
export function buildConversationGraph(
  target: ConversationGraphTarget,
  options: BuildConversationGraphOptions = {},
): Promise<ConversationGraphResult> {
  const vaultDir = conversationVaultDir(target.providerKind, target.slug, target.sessionId);

  if (options.allowStale && !options.force) {
    // Deliberately OUTSIDE the per-conversation queue — the whole point is to
    // answer without waiting on an extraction that may already be running.
    const served = serveStale(vaultDir, target, options);
    if (served) return Promise.resolve(served);
  }

  // Serialize per conversation: a second click (or a background refresh landing
  // mid-build) queues behind the first and then finds a warm cache, instead of
  // racing it on the same vault directory.
  return withConversationLock(vaultDir, () => runBuild(vaultDir, target, options));
}

/**
 * The cached graph plus, when it no longer matches the transcript, a refresh
 * started behind it. Null when there is nothing cached to serve.
 */
function serveStale(
  vaultDir: string,
  target: ConversationGraphTarget,
  options: BuildConversationGraphOptions,
): ConversationGraphResult | null {
  const cache = readCache(vaultDir);
  if (!cache) return null;
  const extractor = options.extractor ?? loadSettings().conversationGraphExtractor;
  const conversation = readConversation(target);
  const fresh = conversation !== null
    && cache.fingerprint === conversationFingerprint(conversation.messages)
    && cache.extractor === extractor;

  // A turn in flight appends to the transcript continuously, so its fingerprint
  // moves every few seconds: refreshing now would extract a snapshot that is
  // outdated before it finishes, once per open, against a provider CLI that is
  // already busy. recordChatTurn syncs when the turn completes — until then,
  // report the staleness but leave the work alone.
  const waitForTurn = !fresh && conversation?.activeTurn === true;
  if (!fresh && !waitForTurn) {
    buildConversationGraph(target, { extractor: options.extractor }).catch(() => {
      /* the caller's follow-up request (or the next turn) retries */
    });
  }
  return toResult(vaultDir, cache, true, !fresh, !fresh && !waitForTurn);
}

/** The conversation as extraction sees it, or null when it cannot be read. */
function readConversation(target: ConversationGraphTarget): Conversation | null {
  try {
    return getEngine(target.providerKind).readSession(target.slug, target.sessionId);
  } catch {
    return null;
  }
}

/**
 * Fire-and-forget background sync, called after each completed turn. Skips
 * conversations the user has never graphed, and is a no-op when the cached
 * fingerprint already covers the new transcript.
 */
export function refreshConversationGraphInBackground(target: ConversationGraphTarget): void {
  const vaultDir = conversationVaultDir(target.providerKind, target.slug, target.sessionId);
  if (!readCache(vaultDir)) return; // never built for this conversation — nothing to keep fresh
  buildConversationGraph(target).catch(() => {
    /* best-effort: the next turn (or an explicit click) retries */
  });
}

/** The cached graph for a conversation, or null when it was never built. */
export function readConversationGraphCache(
  providerKind: EngineKind,
  slug: string,
  sessionId: string,
): ConversationGraphResult | null {
  const vaultDir = conversationVaultDir(providerKind, slug, sessionId);
  const cache = readCache(vaultDir);
  if (!cache) return null;
  return toResult(vaultDir, cache, true);
}

async function runBuild(
  vaultDir: string,
  target: ConversationGraphTarget,
  options: { force?: boolean; extractor?: ConversationGraphExtractor },
): Promise<ConversationGraphResult> {
  const extractor = options.extractor ?? loadSettings().conversationGraphExtractor;
  const engine = getEngine(target.providerKind);
  const conversation = engine.readSession(target.slug, target.sessionId);
  const messages = conversation.messages;
  const cache = options.force ? null : readCache(vaultDir);

  if (cache && cache.extractor === extractor && cache.fingerprint === conversationFingerprint(messages)) {
    return toResult(vaultDir, cache, true);
  }

  // Resume from the cache only when it was produced by the same extractor AND
  // the messages it already covers are still byte-identical — a rewritten or
  // truncated history would otherwise leave entities in the graph that the
  // conversation no longer says anything about.
  const resumable = cache !== null
    && cache.extractor === extractor
    && cache.syncedMessages > 0
    && cache.syncedMessages <= messages.length
    && cache.fingerprint === conversationFingerprint(messages.slice(0, cache.syncedMessages));
  const from = resumable ? cache!.syncedMessages : 0;

  // With a graph already on screen nobody is blocked, so a flaky or cold CLI
  // is worth a second attempt. On the very first build the user is waiting, so
  // fail fast instead of doubling the wait.
  const attempts = cache ? 2 : 1;
  const added = await extractRange(target, conversation, from, extractor, attempts);
  const segments = [...(resumable ? cache!.segments : []), ...added.segments];
  const syncedMessages = from + added.consumed;

  // One doc per segment — NOT one doc for the whole conversation. buildGraph
  // links every pair of entities within a document, so a single whole-transcript
  // doc produces a complete graph (every entity joined to every other), which
  // says nothing. Scoping each doc to one segment makes an edge mean "discussed
  // together", and its weight the number of segments that happened in.
  const docs: IndexedDoc[] = [];
  const entitiesByDoc = new Map<string, ExtractedEntity[]>();
  for (const segment of segments) {
    const doc = segmentDoc(target, conversation, segment);
    if (!doc) continue;
    docs.push(doc);
    entitiesByDoc.set(doc.id, segment.entities);
  }
  if (!docs.length) {
    throw Object.assign(new Error('Conversation has no content to graph'), { status: 400 });
  }

  const graph = buildGraph(docs, (doc) => entitiesByDoc.get(doc.id) || []);
  enrichSummaries(graph);

  ensureConversationVaultScaffold(vaultDir);
  writeGraphToVault(graph, path.join(vaultDir, 'Knowledge Graph'));

  const next: CacheFile = {
    version: CACHE_VERSION,
    // Fingerprint only what was folded in: a backlog left by the chunk cap then
    // reads as stale, and the next sync picks up exactly where this one stopped.
    fingerprint: conversationFingerprint(messages.slice(0, syncedMessages)),
    syncedMessages,
    segments,
    extractor,
    builtAt: graph.builtAt,
    entityCount: graph.stats.entities,
    graph: graphToView(graph),
  };
  writeCache(vaultDir, next);
  return toResult(vaultDir, next, false);
}

/**
 * Extract everything from `from` onwards, in chunks small enough that no chunk
 * is truncated by the extractor's document limit — the reason this cannot just
 * hand the whole transcript over in one pass.
 *
 * Returns how many messages were actually folded in: a failure after the first
 * chunk keeps the progress made rather than discarding it, and the chunk cap
 * leaves the rest for the next sync.
 */
async function extractRange(
  target: ConversationGraphTarget,
  conversation: Conversation,
  from: number,
  extractor: ConversationGraphExtractor,
  attempts: number,
): Promise<{ segments: CacheSegment[]; consumed: number }> {
  const chunks = chunkMessages(conversation.messages.slice(from));
  const segments: CacheSegment[] = [];
  let consumed = 0;

  for (const chunk of chunks.slice(0, MAX_CHUNKS_PER_SYNC)) {
    const start = from + consumed;
    const segment: CacheSegment = { from: start, to: start + chunk.length, entities: [] };
    const doc = segmentDoc(target, conversation, segment);
    if (!doc) {
      consumed += chunk.length; // nothing extractable (e.g. attachments only)
      continue;
    }
    try {
      segment.entities = await extractDoc(doc, target.providerKind, extractor, attempts);
    } catch (error) {
      if (!consumed) throw error; // nothing salvaged — let the caller see why
      break; // keep the progress made; the next sync resumes here
    }
    segments.push(segment);
    consumed += chunk.length;
  }

  if (from === 0 && !consumed) {
    throw Object.assign(new Error('Conversation has no content to graph'), { status: 400 });
  }
  return { segments, consumed };
}

/** Group messages into runs whose text fits one extraction pass. */
function chunkMessages(messages: ChatMessage[]): ChatMessage[][] {
  const chunks: ChatMessage[][] = [];
  let current: ChatMessage[] = [];
  let size = 0;
  for (const message of messages) {
    const length = (message.text || '').length;
    if (current.length && size + length > SNIPPET_MAX) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(message);
    size += length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

async function extractDoc(
  doc: IndexedDoc,
  providerKind: EngineKind,
  extractor: ConversationGraphExtractor,
  attempts: number,
): Promise<ExtractedEntity[]> {
  // The heuristic tags every doc with its project (the repo path) — useful in
  // the shared graph, where it ties a conversation to its codebase, but here it
  // is a node attached to every segment of the one conversation the vault is
  // already about: a hub that adds no information and distorts the layout.
  if (extractor !== 'llm') return extractHeuristic(doc).filter((e) => e.type !== 'project');

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const extraction = await extractKnowledgeWithProviderLlm(doc, providerKind, {
      timeoutMs: LLM_CHUNK_TIMEOUT_MS,
    });
    if (extraction && (extraction.entities.length || extraction.summaryMarkdown)) return extraction.entities;
  }
  throw Object.assign(
    new Error(
      `${providerKind} extraction timed out or returned no usable data. `
      + 'Retry, or switch the extractor to the local parser in Settings.',
    ),
    { status: 502 },
  );
}

/**
 * The document for one segment: the messages it covers, under an id suffixed
 * with its start index so segments of the same conversation stay distinct (and
 * stable across rebuilds — the prefix a resumed sync builds on is unchanged by
 * definition).
 */
function segmentDoc(
  target: ConversationGraphTarget,
  conversation: Conversation,
  segment: CacheSegment,
): IndexedDoc | null {
  const messages = conversation.messages.slice(segment.from, segment.to);
  const doc = buildConversationDoc(
    target.providerKind, target.slug, target.label, target.sessionId, target.mtime,
    { ...conversation, messages },
  );
  if (!doc) return null;
  const title = conversation.title || target.label;
  return {
    ...doc,
    id: `${doc.id}#${segment.from}`,
    title: `${title} (messages ${segment.from + 1}–${segment.to})`,
  };
}

function toResult(
  vaultDir: string,
  cache: CacheFile,
  cached: boolean,
  stale = false,
  syncing = false,
): ConversationGraphResult {
  return {
    stale,
    syncing,
    vaultDir,
    entityCount: cache.entityCount,
    graph: cache.graph,
    builtAt: cache.builtAt,
    extractor: cache.extractor,
    cached,
  };
}

/**
 * Identity of a run of messages: its length plus a hash of every message's
 * role and text. Any new (or edited) message changes it and nothing else does,
 * so a click on an untouched conversation is always a cache hit — and hashing
 * a prefix tells us whether an earlier sync's work is still valid to build on.
 */
function conversationFingerprint(messages: ChatMessage[]): string {
  const hash = createHash('sha1');
  hash.update(`${messages.length}\n`);
  // NUL-separated so no message boundary is ambiguous: two different splits
  // of the same characters must not hash alike.
  for (const message of messages) hash.update(`${message.role}\u0000${message.text}\u0000`);
  return hash.digest('hex');
}

// The cache lives at the vault ROOT, not inside "Knowledge Graph/" — that
// subfolder is cleared and rewritten on every build (see writeGraphToVault).
function cachePath(vaultDir: string): string {
  return path.join(vaultDir, CACHE_FILE);
}

function readCache(vaultDir: string): CacheFile | null {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(vaultDir), 'utf8'));
    if (raw?.version !== CACHE_VERSION) return null;
    if (typeof raw.fingerprint !== 'string' || !raw.fingerprint) return null;
    if (typeof raw.syncedMessages !== 'number' || raw.syncedMessages < 0) return null;
    if (!Array.isArray(raw.segments)) return null;
    if (raw.extractor !== 'local' && raw.extractor !== 'llm') return null;
    if (!raw.graph || !Array.isArray(raw.graph.nodes) || !Array.isArray(raw.graph.edges)) return null;
    return raw as CacheFile;
  } catch {
    return null; // missing or corrupt — treat as "never built"
  }
}

function writeCache(vaultDir: string, cache: CacheFile): void {
  try {
    fs.writeFileSync(cachePath(vaultDir), JSON.stringify(cache));
  } catch {
    /* the vault itself is written — a missing cache only costs a rebuild */
  }
}

// ── Per-conversation write serialization ───────────────────────────────────
// Deliberately NOT the shared vault's graph lock: these vaults are disjoint
// from the shared Knowledge Graph vault and from each other, so a slow LLM
// build of one conversation must not block writes to another.

const chains = new Map<string, Promise<unknown>>();

function withConversationLock<T>(vaultDir: string, fn: () => Promise<T>): Promise<T> {
  const previous = chains.get(vaultDir) ?? Promise.resolve();
  const next = previous.then(fn, fn);
  // Keep the chain alive (and unrejected) so a failed build doesn't poison the
  // queue, and drop it once idle so the map can't grow unbounded.
  const settled = next.then(() => {}, () => {});
  chains.set(vaultDir, settled);
  settled.then(() => {
    if (chains.get(vaultDir) === settled) chains.delete(vaultDir);
  });
  return next;
}

/**
 * A stable, human-readable, collision-free directory name for one
 * conversation's standalone vault: the readable tail of the slug plus a short
 * hash of the full provider/slug/session identity so distinct conversations
 * (even with the same tail) never share a vault, and re-building the same
 * conversation always targets the same directory.
 */
export function conversationVaultDir(providerKind: EngineKind, slug: string, sessionId: string): string {
  const hash = createHash('sha1').update(`${providerKind}:${slug}:${sessionId}`).digest('hex').slice(0, 8);
  const tail = (slug.split('/').pop() || slug).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return path.join(CONVERSATION_VAULTS_DIR, `${tail || 'conversation'}-${hash}`);
}

// Obsidian only treats a folder as a vault once it contains `.obsidian/`, and
// the app's "Open in Obsidian" path refuses to launch without it. Create the
// vault root and seed a `.obsidian/` — reusing the shared vault's config files
// (which enable the graph view) when available so the per-conversation vault
// opens with the same graph-first experience.
function ensureConversationVaultScaffold(vaultDir: string): void {
  const dotObsidian = path.join(vaultDir, '.obsidian');
  fs.mkdirSync(dotObsidian, { recursive: true });
  // Only seed config once, so a rebuild never clobbers settings the user may
  // have changed inside this vault.
  for (const file of ['app.json', 'appearance.json', 'core-plugins.json', 'graph.json']) {
    const dest = path.join(dotObsidian, file);
    if (fs.existsSync(dest)) continue;
    const src = path.join(OBSIDIAN_VAULT_DIR, '.obsidian', file);
    try {
      if (fs.existsSync(src)) fs.copyFileSync(src, dest);
    } catch {
      /* config seeding is best-effort — Obsidian regenerates any missing file */
    }
  }
}

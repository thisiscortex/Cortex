import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Conversation } from '../lib/types';

/**
 * Verifies the per-conversation knowledge graph's cache + background sync:
 *  - a repeat build of an unchanged transcript is served from cache (no
 *    extraction runs) — the whole point of the button not costing a CLI call
 *    every click;
 *  - a new message invalidates it, and the background refresh rebuilds;
 *  - the background refresh stays a no-op for conversations never graphed;
 *  - switching the extractor setting invalidates the cache too;
 *  - opening the graph (`allowStale`) answers from the cache without waiting on
 *    an extraction — including one already running — so the popup never blocks;
 *  - a new message re-extracts ONLY the new messages and appends them to the
 *    stored segments, while a rewritten history falls back to a full pass;
 *  - co-occurrence is scoped to a segment, so entities discussed in unrelated
 *    parts of a conversation are NOT linked (the whole-transcript doc produced
 *    a complete graph — every entity joined to every other — which said nothing).
 *
 * Run: bun scripts/verify-conversation-graph-cache.ts
 */

// State (settings file, conversation vaults) is anchored at CORTEX_PROJECT_DIR
// — point it at a temp dir so the run never touches the developer's real vault.
// `bun:test` exists only under the bun runtime this script runs on, so it is
// imported dynamically to keep the repo's `tsc --noEmit` pass clean.
// @ts-expect-error - no ambient types for bun:test in this project
const { mock } = await import('bun:test');

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-conv-graph-'));
process.env.CORTEX_PROJECT_DIR = stateDir;

// The transcript the fake engine serves, and a counter for how often the LLM
// extractor was actually invoked (a cache hit must never bump it).
let conversation: Conversation = { title: 'Graph cache', messages: [] };
let llmCalls = 0;

const engines = await import('../lib/engines');
mock.module('../lib/engines', () => ({
  ...engines,
  getEngine: () => ({ readSession: () => conversation }),
}));

// Every text the extractor was handed, so a sync can be checked for extracting
// ONLY the new messages. `entity-N` markers in a message come back as entities,
// which is how "no message was skipped" is asserted.
const seen: string[] = [];

function entitiesFrom(text: string, base: string) {
  const markers = [...text.matchAll(/entity-\d+/g)].map((m) => m[0]);
  return [base, ...markers].map((name) => ({ type: 'technology', name, count: 1 }));
}

mock.module('../lib/knowledge-graph/extractor', () => ({
  extractHeuristic: (doc: { snippet: string }) => {
    seen.push(doc.snippet);
    return entitiesFrom(doc.snippet, 'LocalParser');
  },
  extractKnowledgeWithProviderLlm: async (doc: { snippet: string }) => {
    llmCalls++;
    seen.push(doc.snippet);
    return { entities: entitiesFrom(doc.snippet, 'LlmEntity'), summaryMarkdown: '' };
  },
}));

const {
  buildConversationGraph,
  conversationVaultDir,
  readConversationGraphCache,
  refreshConversationGraphInBackground,
} = await import('../lib/knowledge-graph/conversation-graph');

const target = {
  providerKind: 'claude' as const,
  slug: 'projects/demo',
  sessionId: 'session-1',
  label: 'demo',
  mtime: 1,
};

function say(role: 'user' | 'assistant', text: string) {
  conversation = { ...conversation, messages: [...conversation.messages, { role, text } as any] };
}

// A conversation that was never graphed has no cache, and the background sync
// leaves it that way — otherwise every session in the app would pay for an
// extraction the user may never open.
{
  say('user', 'How do we cache the graph?');
  say('assistant', 'Fingerprint the transcript.');
  assert.equal(readConversationGraphCache('claude', target.slug, target.sessionId), null);
  refreshConversationGraphInBackground(target);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(readConversationGraphCache('claude', target.slug, target.sessionId), null);
  assert.equal(llmCalls, 0);
}

// First explicit build extracts; the vault and the cache both land on disk.
{
  const result = await buildConversationGraph(target);
  assert.equal(result.cached, false);
  assert.equal(llmCalls, 1);
  assert.equal(result.extractor, 'llm');
  assert.ok(result.graph.nodes.some((n) => n.name === 'LlmEntity'));
  assert.ok(fs.existsSync(path.join(result.vaultDir, '.obsidian')));
  assert.ok(fs.existsSync(path.join(result.vaultDir, 'Knowledge Graph')));
  assert.equal(result.vaultDir, conversationVaultDir('claude', target.slug, target.sessionId));
}

// Clicking again on an unchanged conversation is a pure cache read.
{
  const result = await buildConversationGraph(target);
  assert.equal(result.cached, true);
  assert.equal(llmCalls, 1);
  assert.ok(result.graph.nodes.some((n) => n.name === 'LlmEntity'));
}

// Concurrent clicks collapse onto one extraction rather than racing on the
// same vault directory.
{
  const before = llmCalls;
  const results = await Promise.all([
    buildConversationGraph(target),
    buildConversationGraph(target),
    buildConversationGraph(target),
  ]);
  assert.equal(llmCalls, before);
  assert.ok(results.every((r) => r.cached));
}

// "Rebuild" forces a fresh extraction even though nothing changed.
{
  const result = await buildConversationGraph(target, { force: true });
  assert.equal(result.cached, false);
  assert.equal(llmCalls, 2);
}

// A new message invalidates the cache, and the background sync — which now has
// a graph to keep current — rebuilds without anyone clicking.
{
  say('user', 'What about new messages?');
  say('assistant', 'They change the fingerprint.');
  refreshConversationGraphInBackground(target);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(llmCalls, 3);

  // …and the click that follows is served from that background-warmed cache.
  const result = await buildConversationGraph(target);
  assert.equal(result.cached, true);
  assert.equal(llmCalls, 3);
}

// Switching the extractor invalidates the cache: a graph built by the LLM must
// not be served as if the local parser had produced it.
{
  const local = await buildConversationGraph(target, { extractor: 'local' });
  assert.equal(local.cached, false);
  assert.equal(llmCalls, 3); // the local parser costs no CLI call
  assert.ok(local.graph.nodes.some((n) => n.name === 'LocalParser'));

  const again = await buildConversationGraph(target, { extractor: 'local' });
  assert.equal(again.cached, true);
  assert.equal(llmCalls, 3);
}

// Opening the graph answers from the cache even when the transcript has moved
// on: the user sees the previous graph immediately, flagged stale, while the
// refresh runs behind it.
{
  say('user', 'One more message.');
  say('assistant', 'Fingerprint moved again.');
  const before = llmCalls;
  const opened = await buildConversationGraph(target, { extractor: 'local', allowStale: true });
  assert.equal(opened.cached, true);
  assert.equal(opened.stale, true);
  assert.equal(opened.syncing, true);
  await new Promise((r) => setTimeout(r, 50)); // let the refresh behind it land
  const after = await buildConversationGraph(target, { extractor: 'local' });
  assert.equal(after.cached, true);
  assert.equal(after.stale, false);
  assert.equal(llmCalls, before); // still the local parser — no CLI call
}

// The slow path this replaced: an open must not queue behind an extraction that
// is already running. A blocking build is held up while the stale open answers.
{
  say('user', 'Now with the slow extractor.');
  say('assistant', 'Blocking build starts.');
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const slowExtractor = mock.module(path.join('..', 'lib', 'knowledge-graph', 'extractor'), () => ({
    extractHeuristic: (doc: { snippet: string }) => {
      seen.push(doc.snippet);
      return entitiesFrom(doc.snippet, 'LocalParser');
    },
    extractKnowledgeWithProviderLlm: async (doc: { snippet: string }) => {
      llmCalls++;
      seen.push(doc.snippet);
      await gate;
      return { entities: entitiesFrom(doc.snippet, 'SlowEntity'), summaryMarkdown: '' };
    },
  }));
  void slowExtractor;

  const blocking = buildConversationGraph(target, { extractor: 'llm' });
  await new Promise((r) => setTimeout(r, 20)); // let it get inside the queue
  const opened = await buildConversationGraph(target, { extractor: 'llm', allowStale: true });
  assert.equal(opened.cached, true); // answered while the build is still stuck
  assert.equal(opened.stale, true);
  release();
  const finished = await blocking;
  assert.equal(finished.cached, false);
  assert.ok(finished.graph.nodes.some((n) => n.name === 'SlowEntity'));
  // Let the refresh the stale open queued behind that build drain, so the next
  // block measures its own extractions rather than this one's tail.
  await new Promise((r) => setTimeout(r, 100));
}

// A turn still in flight keeps appending to the transcript, so its fingerprint
// moves constantly: opening the graph then must NOT start an extraction per
// open — it reports the staleness and leaves the sync to the turn's completion.
{
  say('user', 'Asking mid-turn.');
  conversation = { ...conversation, activeTurn: true };
  const before = llmCalls;
  const opened = await buildConversationGraph(target, { extractor: 'llm', allowStale: true });
  assert.equal(opened.cached, true);
  assert.equal(opened.stale, true);
  assert.equal(opened.syncing, false); // nothing kicked off behind it
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(llmCalls, before);
  conversation = { ...conversation, activeTurn: false };
}

// Incremental sync: a new message re-extracts ONLY that message, and its
// entities are merged into the ones already stored rather than replacing them.
{
  const { loadSettings, saveSettings } = await import('../lib/settings');
  saveSettings({ ...loadSettings(), conversationGraphExtractor: 'local' });

  // Start from a clean conversation so message coverage is easy to reason about.
  conversation = { title: 'Incremental', messages: [] };
  say('user', 'first entity-1');
  say('assistant', 'reply entity-2');
  const first = await buildConversationGraph(target, { extractor: 'local', force: true });
  assert.ok(first.graph.nodes.some((n) => n.name === 'entity-1'));
  assert.ok(first.graph.nodes.some((n) => n.name === 'entity-2'));

  seen.length = 0;
  say('user', 'third entity-3');
  say('assistant', 'fourth entity-4');
  const second = await buildConversationGraph(target, { extractor: 'local' });

  // Only the two NEW messages were handed to the extractor.
  assert.equal(seen.length, 1);
  assert.ok(seen[0].includes('entity-3') && seen[0].includes('entity-4'));
  assert.ok(!seen[0].includes('entity-1'), 'already-synced messages must not be re-extracted');

  // …and the earlier entities survived the merge alongside the new ones.
  for (const name of ['entity-1', 'entity-2', 'entity-3', 'entity-4']) {
    assert.ok(second.graph.nodes.some((n) => n.name === name), `${name} missing from the merged graph`);
  }
  // The entity every chunk reports accumulated instead of resetting to one.
  const parser = second.graph.nodes.find((n) => n.name === 'LocalParser');
  assert.equal(parser?.mentions, 2);
}

// Co-occurrence is per segment, not per conversation. Entities that only ever
// appear in far-apart stretches of the transcript must not be linked, and the
// graph must not be complete (the bug this replaced linked every pair).
{
  conversation = { title: 'Windows', messages: [] };
  const filler = 'y'.repeat(1500); // one chunk per message
  say('user', `${filler} entity-201 entity-202`);
  say('user', `${filler} entity-203 entity-204`);
  const built = await buildConversationGraph(target, { extractor: 'local', force: true });

  const linked = (a: string, b: string) => {
    const ids = new Map(built.graph.nodes.map((n) => [n.name, n.id]));
    return built.graph.edges.some((e) =>
      (e.source === ids.get(a) && e.target === ids.get(b))
      || (e.source === ids.get(b) && e.target === ids.get(a)));
  };
  assert.ok(linked('entity-201', 'entity-202'), 'entities in the same segment must be linked');
  assert.ok(!linked('entity-201', 'entity-203'), 'entities in different segments must NOT be linked');

  const n = built.graph.nodes.length;
  assert.ok(built.graph.edges.length < (n * (n - 1)) / 2, 'the graph must not be complete');
}

// An edge's weight counts the segments a pair was discussed in together, so a
// recurring pair outranks an incidental one.
{
  conversation = { title: 'Weights', messages: [] };
  const filler = 'z'.repeat(1500);
  say('user', `${filler} entity-301 entity-302`);
  say('user', `${filler} entity-301 entity-302`);
  say('user', `${filler} entity-301 entity-303`);
  const built = await buildConversationGraph(target, { extractor: 'local', force: true });
  const ids = new Map(built.graph.nodes.map((n) => [n.name, n.id]));
  const weightOf = (a: string, b: string) => built.graph.edges.find((e) =>
    (e.source === ids.get(a) && e.target === ids.get(b))
    || (e.source === ids.get(b) && e.target === ids.get(a)))?.weight;
  assert.equal(weightOf('entity-301', 'entity-302'), 2, 'a pair discussed twice must weigh 2');
  assert.equal(weightOf('entity-301', 'entity-303'), 1);
}

// A rewritten history cannot be resumed from: the cached entities describe
// messages the conversation no longer contains, so the sync starts over.
{
  conversation = {
    title: 'Incremental',
    messages: [{ role: 'user', text: 'rewritten entity-9' } as any],
  };
  seen.length = 0;
  const rebuilt = await buildConversationGraph(target, { extractor: 'local' });
  assert.equal(seen.length, 1);
  assert.ok(seen[0].includes('entity-9'));
  assert.ok(rebuilt.graph.nodes.some((n) => n.name === 'entity-9'));
  assert.ok(!rebuilt.graph.nodes.some((n) => n.name === 'entity-1'), 'stale entities must not survive a rewrite');
}

// A backlog larger than one sync's chunk budget is not lost: each sync folds in
// what it can, reports itself stale, and the next one resumes where it stopped.
{
  conversation = { title: 'Backlog', messages: [] };
  const long = 'x'.repeat(1500); // forces one chunk per message
  for (let i = 1; i <= 10; i++) say('user', `${long} entity-${100 + i}`);

  let result = await buildConversationGraph(target, { extractor: 'local', force: true });
  assert.equal(result.stale, false); // a completed build reports itself current…
  let opened = await buildConversationGraph(target, { extractor: 'local', allowStale: true });
  assert.equal(opened.stale, true, 'a partially synced backlog must read as stale');

  // Drain it the way repeated syncs would.
  for (let i = 0; i < 5 && opened.stale; i++) {
    result = await buildConversationGraph(target, { extractor: 'local' });
    opened = await buildConversationGraph(target, { extractor: 'local', allowStale: true });
  }
  assert.equal(opened.stale, false, 'repeated syncs must eventually catch up');
  for (let i = 1; i <= 10; i++) {
    assert.ok(result.graph.nodes.some((n) => n.name === `entity-${100 + i}`), `entity-${100 + i} was dropped`);
  }
}

// A flaky extractor (the timeout that made real syncs fail with 502) is retried
// once when a graph is already on screen — nobody is blocked by the retry — but
// NOT on the very first build, where the user is waiting on it.
{
  let failNext = 0;
  mock.module('../lib/knowledge-graph/extractor', () => ({
    extractHeuristic: (doc: { snippet: string }) => entitiesFrom(doc.snippet, 'LocalParser'),
    extractKnowledgeWithProviderLlm: async (doc: { snippet: string }) => {
      llmCalls++;
      if (failNext > 0) {
        failNext--;
        return null; // what a killed CLI looks like from here
      }
      return { entities: entitiesFrom(doc.snippet, 'Recovered'), summaryMarkdown: '' };
    },
  }));

  // With a cache present: first attempt fails, the retry succeeds.
  conversation = { title: 'Retry', messages: [] };
  say('user', 'seed entity-50');
  await buildConversationGraph(target, { extractor: 'llm', force: true });
  say('user', 'again entity-51');
  failNext = 1;
  const before = llmCalls;
  const recovered = await buildConversationGraph(target, { extractor: 'llm' });
  assert.equal(llmCalls, before + 2, 'a failed chunk must be retried once');
  assert.ok(recovered.graph.nodes.some((n) => n.name === 'entity-51'));

  // With no cache at all: fail fast rather than doubling the user's wait.
  fs.rmSync(conversationVaultDir('claude', target.slug, target.sessionId), { recursive: true, force: true });
  failNext = 2;
  const attempted = llmCalls;
  await assert.rejects(
    () => buildConversationGraph(target, { extractor: 'llm' }),
    (e: Error & { status?: number }) => e.status === 502 && /switch the extractor/i.test(e.message),
  );
  assert.equal(llmCalls, attempted + 1, 'the first build must not retry');
}

// The setting is what the un-parameterized path reads: with `local` persisted,
// the button build stops calling the LLM.
{
  const { loadSettings, saveSettings } = await import('../lib/settings');
  saveSettings({ ...loadSettings(), conversationGraphExtractor: 'local' });
  say('user', 'And the setting?');
  say('assistant', 'It picks the extractor.');
  const before = llmCalls;
  const result = await buildConversationGraph(target);
  assert.equal(result.cached, false);
  assert.equal(result.extractor, 'local');
  assert.equal(llmCalls, before);
}

fs.rmSync(stateDir, { recursive: true, force: true });
console.log('verify-conversation-graph-cache: OK');

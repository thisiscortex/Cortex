import assert from 'node:assert/strict';
import { applySessionTranscriptPollPage, resetSessionTranscriptPollState, type SessionTranscriptPollState } from '../lib/session-transcripts/poll-state';
import { snapshotSessionTranscriptPages } from '../lib/session-transcripts/page-client';
import { forgetWorkerHistory, readWorkerHistoryMessages, rememberWorkerHistory, restoreWorkerHistory } from '../components/session-workspace/workerTranscriptHistoryCache';

const url = '/api/session/fixture/history-restore?provider=codex';
const conversation = { cwd: '/fixture', lifecycle: { status: 'inactive' as const, persistedActiveTurn: false }, title: { status: 'unavailable' as const }, representationRevision: 'fixture' };
const page = (generation: string, start: number, end: number, total = 600) => ({
  schemaVersion: 1 as const, generation,
  items: Array.from({ length: end - start }, (_, index) => ({ position: start + index, itemId: `row-${start + index}`, message: { role: 'assistant', text: `${generation}-${start + index}` }, fragmentedFields: [] })),
  fragments: [], operations: [], pagination: { start, totalItems: total, totalEntries: total, nextCursor: start ? `${generation}-${start}` : null },
});
const apply = (state: SessionTranscriptPollState, payload: ReturnType<typeof page>, mode: 'refresh' | 'earlier' | 'restore' = 'refresh') => applySessionTranscriptPollPage({ state, navigationEpoch: state.navigationEpoch, request: state.appliedRequest + 1, page: payload, conversation, cursorMode: mode, retainLoadedRange: true });

let state = apply(resetSessionTranscriptPollState(1), page('a', 400, 600));
state = apply(state, page('a', 200, 400), 'earlier');
rememberWorkerHistory(`${url.replace('?', '/page?')}&limit=200&direction=backward`, state);
assert.equal(readWorkerHistoryMessages(url)?.length, 400, 'cache uses the assembled window, not the opening page');
let restored = restoreWorkerHistory(url, 3);
assert.equal(restored.appliedRequest, 0, 'cached lifecycle must require fresh validation');
assert.equal(restored.navigationEpoch, 3);
restored = apply(restored, page('a', 400, 600));
assert.equal(snapshotSessionTranscriptPages(restored.active).messages.length, 400);
assert.equal(restored.active.nextCursor, 'a-200');
assert.equal(applySessionTranscriptPollPage({ state: restored, navigationEpoch: 1, request: 100, page: page('wrong-session', 0, 1, 1), conversation }), restored, 'late navigation cannot overwrite restored history');

// A source append must revalidate the old range before publishing a new generation.
restored = apply(restored, page('b', 405, 605, 605));
assert.equal(restored.active.generation, 'a');
assert.equal(restored.staged?.generation, 'b');
restored = apply(restored, page('b', 205, 405, 605), 'restore');
assert.equal(restored.active.generation, 'a');
restored = apply(restored, page('b', 5, 205, 605), 'restore');
assert.equal(restored.staged, null);
assert.equal(restored.active.generation, 'b');
assert.equal(restored.retainedRange?.start, 200, 'automatic page overshoot cannot keep expanding the requested range');
assert(snapshotSessionTranscriptPages(restored.active).messages.every(row => row.text.startsWith('b-')));

restored = apply(restored, page('b', 0, 5, 605), 'earlier');
restored = apply(restored, page('b', 405, 605, 605));
assert.equal(restored.active.nextCursor, null, 'refresh cannot resurrect an exhausted cursor');
restored = apply(restored, page('short', 0, 20, 20));
assert.equal(snapshotSessionTranscriptPages(restored.active).messages.length, 20, 'truncation replaces old content, never concatenates stale rows');

// Body eviction preserves a small range hint, then auto-backfills on return.
rememberWorkerHistory(url, state);
for (let i = 0; i < 8; i++) rememberWorkerHistory(`/api/session/fixture/eviction-${i}?provider=codex`, state);
assert.equal(readWorkerHistoryMessages(url), null);
let evicted = restoreWorkerHistory(url, 4);
assert.deepEqual(evicted.retainedRange, { start: 200, depth: 400 });
evicted = apply(evicted, page('a', 400, 600));
assert.equal(evicted.active.generation, null);
assert.equal(evicted.staged?.generation, 'a');
evicted = apply(evicted, page('a', 200, 400), 'restore');
assert.equal(snapshotSessionTranscriptPages(evicted.active).messages.length, 400);
forgetWorkerHistory(url);
for (let i = 0; i < 8; i++) forgetWorkerHistory(`/api/session/fixture/eviction-${i}?provider=codex`);
assert.equal(restoreWorkerHistory(url, 5).retainedRange, undefined);

// A materialized message shares an ordinary UTF-16 text value with its DTO.
// Counting two full copies falsely evicts a resident body at the 32 MiB boundary.
const largeUrl = '/api/session/fixture/shared-large-body?provider=codex';
const largeText = '漢'.repeat(8 * 1024 * 1024);
const largePage = page('large', 0, 1, 1);
largePage.items[0].message.text = largeText;
const largeState = apply(resetSessionTranscriptPollState(1), largePage);
rememberWorkerHistory(largeUrl, largeState);
assert.equal(readWorkerHistoryMessages(largeUrl)?.[0]?.text, largeText, 'shared DTO text stays resident within the body budget');
assert.equal(restoreWorkerHistory(largeUrl, 2).active, largeState.active, 'return restores the complete cached state without a cursor walk');
assert.equal(restoreWorkerHistory(largeUrl, 2).appliedRequest, 0, 'retained content does not grant fresh lifecycle authority');
forgetWorkerHistory(largeUrl);

// Fragment text and its assembled value both need accounting; oversized bodies
// still leave only the small range hint rather than bypassing the 32 MiB cap.
const fragmentedState = applySessionTranscriptPollPage({
  state: resetSessionTranscriptPollState(1), navigationEpoch: 1, request: 1,
  conversation, retainLoadedRange: true, page: {
    schemaVersion: 1, generation: 'large-fragment',
    items: [{ position: 0, itemId: 'large-fragment', message: { role: 'assistant', text: '' }, fragmentedFields: [{ field: 'text' }] }],
    fragments: [{ position: 1, itemId: 'large-fragment', field: 'text', fragmentId: 'large-text', offsetBytes: 0, totalBytes: Buffer.byteLength(largeText), text: largeText }],
    operations: [], pagination: { start: 0, totalItems: 1, totalEntries: 2, nextCursor: null },
  },
});
rememberWorkerHistory(largeUrl, fragmentedState);
assert.equal(readWorkerHistoryMessages(largeUrl), null, 'separate fragment/materialization bodies cannot exceed the cache cap');
assert.deepEqual(restoreWorkerHistory(largeUrl, 2).retainedRange, { start: 0, depth: 2 });
forgetWorkerHistory(largeUrl);
console.log('History restore: assembled cache, cursor, append, truncation, navigation and eviction passed.');

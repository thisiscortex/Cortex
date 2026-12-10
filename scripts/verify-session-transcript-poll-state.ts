import assert from 'node:assert/strict';
import { applySessionTranscriptPollPage, EMPTY_SESSION_TRANSCRIPT_POLL_STATE, resetSessionTranscriptPollState } from '../lib/session-transcripts/poll-state';
import { snapshotSessionTranscriptPages } from '../lib/session-transcripts/page-client';

const conversation = {
  cwd: '/fixture',
  lifecycle: { status: 'inactive' as const, persistedActiveTurn: false },
  title: { status: 'available' as const, value: 'Old title' },
  representationRevision: 'representation-a',
};
let state = resetSessionTranscriptPollState(7);
state = applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 1, conversation, page: {
  schemaVersion: 1, generation: 'a', items: [{ position: 0, itemId: 'a', message: { role: 'assistant', text: 'old' }, fragmentedFields: [] }], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
} });
assert.deepEqual(snapshotSessionTranscriptPages(state.active).messages, [{ role: 'assistant', text: 'old' }]);
assert.deepEqual(state.conversation, conversation);
const firstActive = state.active;
const firstConversation = state.conversation;
const unchangedState = applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 2, conversation: { ...conversation, lifecycle: { ...conversation.lifecycle }, title: { ...conversation.title } }, page: {
  schemaVersion: 1, generation: 'a', items: [{ position: 0, itemId: 'a', message: { role: 'assistant', text: 'old' }, fragmentedFields: [] }], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
} });
assert.equal(unchangedState.active, firstActive, 'an unchanged poll must preserve the active page identity');
assert.equal(unchangedState.conversation, firstConversation, 'an unchanged poll must preserve the conversation envelope identity');
state = applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 2, conversation: {
  cwd: '/fixture',
  lifecycle: { status: 'active', persistedActiveTurn: true },
  title: { status: 'available', value: 'Renamed while running' },
  representationRevision: 'representation-b',
}, page: {
  schemaVersion: 1, generation: 'a', items: [], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
} });
assert.deepEqual(snapshotSessionTranscriptPages(state.active).messages, [{ role: 'assistant', text: 'old' }], 'metadata-only representation changes must not reset a complete generation');
assert.deepEqual(state.conversation, {
  cwd: '/fixture',
  lifecycle: { status: 'active', persistedActiveTurn: true },
  title: { status: 'available', value: 'Renamed while running' },
  representationRevision: 'representation-b',
});
state = applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 3, conversation, page: {
  schemaVersion: 1, generation: 'b', items: [], fragments: [{ position: 1, itemId: 'b', field: 'text', fragmentId: 'b1', offsetBytes: 3, totalBytes: 6, text: 'def' }], operations: [], pagination: { totalItems: 1, totalEntries: 3, nextCursor: 'older' },
} });
assert.equal(state.active.generation, 'a', 'a fragment-only replacement generation must preserve the last complete view');
assert.deepEqual(snapshotSessionTranscriptPages(state.active).messages, [{ role: 'assistant', text: 'old' }]);
assert.equal(state.staged?.generation, 'b');
assert.equal(state.staged?.pendingFragments.size, 1);
state = applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 4, conversation, page: {
  schemaVersion: 1, generation: 'b', items: [{ position: 0, itemId: 'b', message: { role: 'assistant' }, fragmentedFields: [{ field: 'text' }] }], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 3, nextCursor: 'older' },
} });
assert.equal(state.active.generation, 'a', 'an envelope with only a suffix still cannot replace the last-good generation');
assert.equal(state.staged?.generation, 'b');
state = applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 5, conversation, page: {
  schemaVersion: 1, generation: 'b', items: [], fragments: [{ position: 2, itemId: 'b', field: 'text', fragmentId: 'b0', offsetBytes: 0, totalBytes: 6, text: 'abc' }], operations: [], pagination: { totalItems: 1, totalEntries: 3, nextCursor: null },
} });
assert.deepEqual(snapshotSessionTranscriptPages(state.active).messages, [{ role: 'assistant', text: 'abcdef' }]);
assert.equal(state.staged, null, 'the staged generation activates only after its required envelope and fragments are complete');
const hiddenOnly = applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 6, conversation, page: {
  schemaVersion: 1, generation: 'hidden-only', items: [{ position: 0, itemId: 'hidden', message: { role: 'user', text: '' }, fragmentedFields: [], materialization: { hidden: true } }], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
} });
assert.equal(hiddenOnly.active.generation, 'hidden-only', 'a complete hidden-only page is not an unresolved fragment window');
const emptyComplete = applySessionTranscriptPollPage({ state: hiddenOnly, navigationEpoch: 7, request: 7, conversation, page: {
  schemaVersion: 1, generation: 'empty', items: [], fragments: [], operations: [], pagination: { totalItems: 0, totalEntries: 0, nextCursor: null },
} });
assert.equal(emptyComplete.active.generation, 'empty', 'a genuinely empty completed conversation must publish rather than remain staged');
const updateBeforeEnvelope = applySessionTranscriptPollPage({ state: emptyComplete, navigationEpoch: 7, request: 8, conversation, page: {
  schemaVersion: 1, generation: 'update-first', items: [], fragments: [], operations: [{ position: 1, type: 'update', itemId: 'update-target', materialization: { mcpUi: { id: 'ui', uri: 'ui://fixture' } } }], pagination: { totalItems: 1, totalEntries: 2, nextCursor: 'older' },
} });
assert.equal(updateBeforeEnvelope.active.generation, 'empty', 'an update before its envelope is an unresolved replacement window');
assert.equal(updateBeforeEnvelope.staged?.generation, 'update-first');
let cursorState = resetSessionTranscriptPollState(9);
cursorState = applySessionTranscriptPollPage({ state: cursorState, navigationEpoch: 9, request: 1, conversation, cursorMode: 'earlier', page: {
  schemaVersion: 1, generation: 'cursor-gen', items: [{ position: 0, itemId: 'cursor', message: { role: 'assistant', text: 'cursor' }, fragmentedFields: [] }], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: 'oldest-cursor' },
} });
cursorState = applySessionTranscriptPollPage({ state: cursorState, navigationEpoch: 9, request: 2, conversation, cursorMode: 'refresh', page: {
  schemaVersion: 1, generation: 'cursor-gen', items: [], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: 'latest-cursor' },
} });
assert.equal(cursorState.active.nextCursor, 'oldest-cursor', 'a latest refresh must retain the earliest loaded cursor');
cursorState = applySessionTranscriptPollPage({ state: cursorState, navigationEpoch: 9, request: 3, conversation, cursorMode: 'earlier', page: {
  schemaVersion: 1, generation: 'cursor-gen', items: [], fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: 'older-cursor' },
} });
assert.equal(cursorState.active.nextCursor, 'older-cursor', 'only Load Earlier advances the retained cursor');
assert.equal(applySessionTranscriptPollPage({ state, navigationEpoch: 6, request: 8, conversation, page: { schemaVersion: 1, generation: 'c', items: [], fragments: [], operations: [], pagination: { totalItems: 0, totalEntries: 0, nextCursor: null } } }), state);
assert.equal(applySessionTranscriptPollPage({ state, navigationEpoch: 7, request: 2, conversation, page: { schemaVersion: 1, generation: 'c', items: [], fragments: [], operations: [], pagination: { totalItems: 0, totalEntries: 0, nextCursor: null } } }), state);
assert.equal(EMPTY_SESSION_TRANSCRIPT_POLL_STATE.active.generation, null);
console.log('Session transcript poll state verification passed.');

import assert from 'node:assert/strict';
import {
  applySessionTranscriptPage,
  EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE,
  latestSessionTranscriptPageLegacyProjection,
  snapshotSessionTranscriptPages,
  type SessionTranscriptPageClientPayload,
} from '../lib/session-transcripts/page-client';

const first: SessionTranscriptPageClientPayload = {
  schemaVersion: 1,
  generation: 'generation-a',
  items: [
    {
      position: 0,
      itemId: 'user',
      message: { role: 'user', text: 'prompt' },
      fragmentedFields: [],
    },
    {
      position: 1,
      itemId: 'assistant',
      message: { role: 'assistant', toolUses: [{ name: 'tool' }] },
      fragmentedFields: [{ field: 'text' }, { field: 'tool_input', fieldIndex: 0 }],
    },
    {
      position: 4,
      itemId: 'hidden',
      message: { role: 'user', text: '' },
      fragmentedFields: [],
      materialization: { hidden: true },
    },
  ],
  fragments: [
    { position: 2, itemId: 'assistant', field: 'text', fragmentId: 'text-0', offsetBytes: 0, totalBytes: 11, text: 'hello ' },
    { position: 3, itemId: 'assistant', field: 'tool_input', fieldIndex: 0, fragmentId: 'tool-0', offsetBytes: 0, totalBytes: 11, text: '{"value":1}' },
  ],
  operations: [],
  pagination: { totalItems: 3, totalEntries: 6, nextCursor: 'cursor-a' },
};

let state = applySessionTranscriptPage(EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE, first);
let snapshot = snapshotSessionTranscriptPages(state);
assert.deepEqual(snapshot.messages, [{ role: 'user', text: 'prompt' }], 'incomplete fragment fields stay out of the renderer projection');
assert.equal(snapshot.incompleteItemCount, 1);
assert.equal(latestSessionTranscriptPageLegacyProjection(first), null, 'latest-page compatibility projection must reject incomplete fields');
const firstUser = snapshot.messages[0];
assert.equal(snapshotSessionTranscriptPages(state), snapshot, 'unchanged state reuses its materialized snapshot');

state = applySessionTranscriptPage(state, {
  schemaVersion: 1,
  generation: 'generation-a',
  items: [],
  fragments: [
    { position: 5, itemId: 'assistant', field: 'text', fragmentId: 'text-1', offsetBytes: 6, totalBytes: 11, text: 'world' },
  ],
  operations: [
    { position: 6, type: 'update', itemId: 'assistant', materialization: { mcpUi: { id: 'ui-id', uri: 'ui://fixture' } } },
  ],
  pagination: { totalItems: 3, totalEntries: 7, nextCursor: null },
});
snapshot = snapshotSessionTranscriptPages(state);
assert.equal(snapshot.messages[0], firstUser, 'completing another item preserves an unchanged message identity');
assert.deepEqual(snapshot.messages, [
  { role: 'user', text: 'prompt' },
  { role: 'assistant', text: 'hello world', toolUses: [{ name: 'tool', input: { value: 1 }, ui: { id: 'ui-id', uri: 'ui://fixture' } }] },
]);
assert.equal(snapshot.incompleteItemCount, 0);
const priorAssistant = snapshot.messages[1];
const uiChanged = applySessionTranscriptPage(state, {
  schemaVersion: 1, generation: 'generation-a', items: [], fragments: [],
  operations: [{ position: 7, type: 'update', itemId: 'assistant', materialization: { mcpUi: { id: 'changed-ui', uri: 'ui://changed' } } }],
  pagination: { totalItems: 3, totalEntries: 8, nextCursor: null },
});
const uiSnapshot = snapshotSessionTranscriptPages(uiChanged);
assert.equal(uiSnapshot.messages[0], firstUser, 'MCP UI changes must not rebuild an unrelated message');
assert.notEqual(uiSnapshot.messages[1], priorAssistant, 'MCP UI changes invalidate their affected message');
assert.equal(uiSnapshot.messages[1]?.toolUses?.[0]?.ui?.id, 'changed-ui');
assert.equal(priorAssistant?.toolUses?.[0]?.ui?.id, 'ui-id', 'materializing a later UI update cannot mutate an earlier snapshot');
const completeProjection = latestSessionTranscriptPageLegacyProjection({
  ...first,
  fragments: [...first.fragments, { position: 5, itemId: 'assistant', field: 'text', fragmentId: 'text-1', offsetBytes: 6, totalBytes: 11, text: 'world' }],
  operations: [{ position: 6, type: 'update', itemId: 'assistant', materialization: { mcpUi: { id: 'ui-id', uri: 'ui://fixture' } } }],
  pagination: { totalItems: 3, totalEntries: 7, nextCursor: null },
});
assert.deepEqual(completeProjection?.pagination, { pageStart: 1, pageEnd: 3, totalMessages: 3, nextBefore: 1, estimatedContextTokens: 0 });

state = applySessionTranscriptPage(EMPTY_SESSION_TRANSCRIPT_PAGE_CLIENT_STATE, {
  schemaVersion: 1,
  generation: 'generation-before-envelope',
  items: [],
  fragments: [{ position: 1, itemId: 'late-item', field: 'text', fragmentId: 'late-text', offsetBytes: 0, totalBytes: 4, text: 'late' }],
  operations: [{ position: 2, type: 'update', itemId: 'late-item', materialization: { mcpUi: { id: 'late-ui', uri: 'ui://late' } } }],
  pagination: { totalItems: 1, totalEntries: 3, nextCursor: 'earlier' },
});
state = applySessionTranscriptPage(state, {
  schemaVersion: 1,
  generation: 'generation-before-envelope',
  items: [{ position: 0, itemId: 'late-item', message: { role: 'assistant', toolUses: [{ name: 'late-tool' }] }, fragmentedFields: [{ field: 'text' }] }],
  fragments: [],
  operations: [],
  pagination: { totalItems: 1, totalEntries: 3, nextCursor: null },
});
snapshot = snapshotSessionTranscriptPages(state);
assert.deepEqual(snapshot.messages, [{ role: 'assistant', text: 'late', toolUses: [{ name: 'late-tool', ui: { id: 'late-ui', uri: 'ui://late' } }] }], 'backward traversal retains fragments and updates received before their envelope');

state = applySessionTranscriptPage(state, {
  schemaVersion: 1,
  generation: 'generation-b',
  items: [{ position: 0, itemId: 'replacement', message: { role: 'assistant', text: 'replacement' }, fragmentedFields: [] }],
  fragments: [],
  operations: [],
  pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
});
snapshot = snapshotSessionTranscriptPages(state);
assert.deepEqual(snapshot.messages, [{ role: 'assistant', text: 'replacement' }], 'a generation change must discard old partial fragments and items');
assert.equal(snapshot.messages[0]?.transcriptItemId, 'replacement', 'worker item identity must remain available to the renderer');
assert.equal(Object.keys(snapshot.messages[0] || {}).includes('transcriptItemId'), false, 'worker item identity must stay non-enumerable');

const stableState = state;
state = applySessionTranscriptPage(state, {
  schemaVersion: 1,
  generation: 'generation-b',
  items: [{ position: 0, itemId: 'replacement', message: { role: 'assistant', text: 'replacement' }, fragmentedFields: [] }],
  fragments: [],
  operations: [],
  pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
});
assert.equal(state, stableState, 'an identical parsed poll page must retain the active page state identity');
const priorMessage = snapshotSessionTranscriptPages(state).messages[0];
state = applySessionTranscriptPage(state, {
  schemaVersion: 1, generation: 'generation-b',
  items: [{ position: 0, itemId: 'replacement', message: { role: 'assistant', text: 'edited' }, fragmentedFields: [] }],
  fragments: [], operations: [], pagination: { totalItems: 1, totalEntries: 1, nextCursor: null },
});
assert.notEqual(snapshotSessionTranscriptPages(state).messages[0], priorMessage, 'an edited envelope must invalidate the materialized message');
assert.equal(snapshotSessionTranscriptPages(state).messages[0]?.text, 'edited');

console.log('Session transcript page client verification passed.');

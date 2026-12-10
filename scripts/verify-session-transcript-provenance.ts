import assert from 'node:assert/strict';
import { normalizeCodexTranscriptLines, normalizeCodexTranscriptRecordSource } from '../lib/session-transcripts/codex-parser';

function event(type: string, payload: Record<string, unknown>, timestamp = '2026-09-15T00:00:00.000Z'): string {
  return JSON.stringify({ type, timestamp, payload });
}

const lines = [
  event('turn_context', { session_id: 'provenance-session', cwd: '/fixture/provenance' }),
  event('response_item', { id: 'user-event', role: 'user', content: 'provenance prompt' }),
  event('response_item', { id: 'tool-event', role: 'assistant', type: 'custom_tool_call', name: 'fixture_tool', input: { value: 1 }, turn_id: 'turn-a' }),
  event('event_msg', { type: 'mcp_tool_call_end', event_id: 'mcp-event', turn_id: 'turn-a', result: { Ok: { content: [{ type: 'text', text: 'ui' }] } } }),
  event('response_item', { id: 'assistant-event', role: 'assistant', content: 'assistant before usage', turn_id: 'turn-a' }),
  event('event_msg', { type: 'token_count', event_id: 'usage-event', turn_id: 'turn-a', info: { last_token_usage: { input_tokens: 9, output_tokens: 4, total_tokens: 13 } } }),
  event('event_msg', { type: 'agent_reasoning', event_id: 'reasoning-event', turn_id: 'turn-b', text: 'same timestamp reasoning' }),
  event('response_item', { id: 'summary-event', type: 'reasoning', turn_id: 'turn-b', summary: [{ text: 'same timestamp reasoning' }] }),
  event('event_msg', { type: 'task_complete', turn_id: 'turn-b' }),
];

let offset = 0;
const records = lines.map((line, recordOrdinal) => {
  const startByte = offset;
  offset += Buffer.byteLength(line, 'utf8') + 1;
  return { line, startByte, endByte: offset, recordOrdinal };
});

const hooks = {
  mcpUiResourceIntent: () => ({ handled: true, ui: { uri: 'ui://provenance' } }),
};

const legacy = normalizeCodexTranscriptLines(lines, hooks);
const paged = normalizeCodexTranscriptRecordSource({ records: () => records }, hooks);

assert.deepEqual(
  { ...paged, operations: undefined },
  { ...legacy, operations: undefined },
  'provenance entrypoint must preserve the legacy parsed transcript exactly',
);

assert.deepEqual(
  paged.operations.map((operation) => [operation.type, operation.messageIndex, operation.source.recordOrdinal, operation.source.startByte, operation.source.endByte]),
  [
    ['append', 0, 1, records[1].startByte, records[1].endByte],
    ['append', 1, 2, records[2].startByte, records[2].endByte],
    ['update', 1, 3, records[3].startByte, records[3].endByte],
    ['append', 2, 4, records[4].startByte, records[4].endByte],
    ['update', 2, 5, records[5].startByte, records[5].endByte],
    ['append', 3, 6, records[6].startByte, records[6].endByte],
  ],
);

assert.equal(paged.operations[1]?.source.eventIdentity, 'tool-event');
assert.equal(paged.operations[2]?.source.eventIdentity, 'mcp-event');
assert.equal(paged.operations[3]?.source.eventIdentity, 'assistant-event');
assert.equal(paged.operations[4]?.source.eventIdentity, 'usage-event');
assert.equal(paged.operations[5]?.source.turnIdentity, 'turn-b');
assert.equal(paged.operations[5]?.source.emissionOrdinal, 0);
assert.equal(paged.operations[2]?.hostFact?.type, 'mcp_ui');
assert.deepEqual(paged.operations[2]?.hostFact?.content, [{ type: 'text', text: 'ui' }]);
assert.equal(paged.messages.length, 4, 'duplicate reasoning summary must not receive an append operation');
assert.equal(paged.messages[1]?.toolUses?.at(-1)?.ui && typeof paged.messages[1]?.toolUses?.at(-1)?.ui, 'object');
assert.equal(paged.messages[2]?.usage?.tokens.total, 13);

assert.throws(
  () => normalizeCodexTranscriptRecordSource({ records: () => records }, { changeSummaryPolicy: (messages) => messages }),
  /cannot materialize host change summaries/,
);

console.log('Session transcript provenance verification passed.');

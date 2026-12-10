import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { CodexParsedTranscriptWithProvenance, CodexParserMessageProvenance } from '../lib/session-transcripts/codex-parser';
import {
  buildSessionTranscriptPage,
  projectSessionTranscriptPages,
  type SessionTranscriptPage,
} from '../lib/session-transcripts/page-contract';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const identity = {
  provider: 'codex' as const,
  homeIdentity: 'home:1:2',
  sessionId: 'session-page',
  fileRevision: '1:2:3:4:5',
  parserArtifactSha256: 'a'.repeat(64),
};

function source(recordOrdinal: number, eventIdentity: string, turnIdentity: string | null = null): CodexParserMessageProvenance {
  return {
    recordOrdinal,
    startByte: recordOrdinal * 100,
    endByte: recordOrdinal * 100 + 99,
    eventIdentity,
    turnIdentity,
    emissionOrdinal: 0,
  };
}

function parsedWithAppends(messages: CodexParsedTranscriptWithProvenance['messages']): CodexParsedTranscriptWithProvenance {
  return {
    sessionId: 'session-page',
    cwd: '/fixture/page',
    derivedTitle: 'Page fixture',
    messages,
    contextUsage: null,
    activeTurn: false,
    openTurnIds: [],
    project: null,
    operations: messages.map((_, messageIndex) => ({ type: 'append' as const, messageIndex, source: source(messageIndex, `event-${messageIndex}`) })),
  };
}

function assertPageCap(page: SessionTranscriptPage): void {
  assert.ok(Buffer.byteLength(JSON.stringify(page), 'utf8') <= MAX_RESPONSE_BYTES, 'page response must stay within the 2 MiB contract cap');
  const positions = [...page.items, ...page.fragments, ...page.operations].map((entry) => entry.position);
  assert.equal(positions.length, page.end - page.start, 'each selector position must have one DTO entry');
  assert.deepEqual([...positions].sort((left, right) => left - right), Array.from({ length: page.end - page.start }, (_, index) => page.start + index));
}

function traverse(
  parsed: CodexParsedTranscriptWithProvenance,
  direction: 'forward' | 'backward',
  limit: number,
): readonly SessionTranscriptPage[] {
  const probe = buildSessionTranscriptPage(parsed, identity, { start: 0, limit: 1, maxResponseBytes: MAX_RESPONSE_BYTES });
  let start = direction === 'forward' ? 0 : Math.max(0, probe.totalEntries - 1);
  const pages: SessionTranscriptPage[] = [];
  for (let safety = 0; safety <= probe.totalEntries + 1; safety += 1) {
    const page = buildSessionTranscriptPage(parsed, identity, { start, limit, direction, maxResponseBytes: MAX_RESPONSE_BYTES });
    assertPageCap(page);
    pages.push(page);
    if (page.nextStart === null) return pages;
    assert.notEqual(page.nextStart, start, 'the selector must advance');
    start = page.nextStart;
  }
  throw new Error('Transcript page traversal did not terminate.');
}

function assertProjection(parsed: CodexParsedTranscriptWithProvenance, direction: 'forward' | 'backward', limit: number): readonly SessionTranscriptPage[] {
  const pages = traverse(parsed, direction, limit);
  const allPositions = pages.flatMap((page) => [...page.items, ...page.fragments, ...page.operations].map((entry) => entry.position)).sort((left, right) => left - right);
  assert.deepEqual(allPositions, Array.from({ length: pages[0]?.totalEntries ?? 0 }, (_, index) => index), 'traversal must contain neither duplicate nor omitted selector entries');
  const projected = projectSessionTranscriptPages(pages);
  assert.deepEqual(projected.messages, parsed.messages, 'joined pages must reproduce the full legacy parser message projection');
  return pages;
}

const small: CodexParsedTranscriptWithProvenance = {
  ...parsedWithAppends([
    { role: 'user', text: 'one' },
    { role: 'assistant', text: '', toolUses: [{ name: 'tool', input: { value: 1 } }] },
    { role: 'assistant', text: 'two' },
  ]),
  operations: [
    { type: 'append', messageIndex: 0, source: source(0, 'u1') },
    { type: 'append', messageIndex: 1, source: source(1, 'tool1', 'turn-1') },
    { type: 'update', messageIndex: 1, source: source(2, 'mcp1', 'turn-1'), hostFact: { type: 'mcp_ui', content: [{ type: 'text', text: 'ui' }] } },
    { type: 'append', messageIndex: 2, source: source(3, 'a1', 'turn-1') },
  ],
};
const first = buildSessionTranscriptPage(small, identity, { start: 0, limit: 2, maxResponseBytes: MAX_RESPONSE_BYTES });
assert.equal(first.totalItems, 3);
assert.equal(first.totalEntries, 4, 'late updates are their own chronological selector entry');
assert.equal(first.items.length, 2);
assert.equal(first.fragments.length, 0);
assert.equal(first.operations.length, 0);
assert.equal(first.nextStart, 2);
const second = buildSessionTranscriptPage(small, identity, { start: first.nextStart!, limit: 2, maxResponseBytes: MAX_RESPONSE_BYTES });
assert.deepEqual(second.operations.map((operation) => operation.source.eventIdentity), ['mcp1']);
assert.equal(second.operations[0]?.hostFact?.type, 'mcp_ui');
assert.deepEqual(second.operations[0]?.hostFact?.content, [{ type: 'text', text: 'ui' }]);
assert.deepEqual(second.items.map((item) => item.provenance.eventIdentity), ['a1']);
assert.equal(second.items[0]?.hostFact?.type, 'change_summary');
assert.deepEqual(second.items[0]?.hostFact?.toolUses, [{ name: 'tool', input: { value: 1 } }]);
assertProjection(small, 'forward', 2);
assertProjection(small, 'backward', 2);

const stableBeforeAppend = parsedWithAppends([
  { role: 'user', text: 'stable prompt' },
  { role: 'assistant', text: 'stable answer' },
]);
const stableAfterAppend = parsedWithAppends([
  ...stableBeforeAppend.messages,
  { role: 'user', text: 'new append' },
]);
const beforeAppendPage = buildSessionTranscriptPage(stableBeforeAppend, identity, { start: 0, limit: 500, maxResponseBytes: MAX_RESPONSE_BYTES });
const afterAppendPage = buildSessionTranscriptPage(stableAfterAppend, { ...identity, fileRevision: '1:2:3:4:6' }, { start: 0, limit: 500, maxResponseBytes: MAX_RESPONSE_BYTES });
assert.notEqual(beforeAppendPage.generation, afterAppendPage.generation, 'an append must still advance the page generation');
assert.deepEqual(
  afterAppendPage.items.slice(0, 2).map((item) => item.itemId),
  beforeAppendPage.items.map((item) => item.itemId),
  'existing item IDs must remain stable when only the file generation advances',
);
assert.notEqual(afterAppendPage.items[2]?.itemId, beforeAppendPage.items[1]?.itemId, 'the appended row must receive its own item identity');

const atFragmentLimit = parsedWithAppends([{ role: 'user', text: 'x'.repeat(64 * 1024) }]);
const exactLimitPage = buildSessionTranscriptPage(atFragmentLimit, identity, { start: 0, limit: 500, maxResponseBytes: MAX_RESPONSE_BYTES });
assert.equal(exactLimitPage.fragments.length, 0, 'a field exactly at the fragment boundary remains in its item envelope');
const justOverFragmentLimit = parsedWithAppends([{ role: 'user', text: `${'x'.repeat(64 * 1024)}😀` }]);
assert.ok(buildSessionTranscriptPage(justOverFragmentLimit, identity, { start: 0, limit: 500, maxResponseBytes: MAX_RESPONSE_BYTES }).fragments.length > 0);

const giant: CodexParsedTranscriptWithProvenance = {
  ...parsedWithAppends([
    {
      role: 'assistant',
      text: '😀'.repeat(700_000),
      thinking: '日本語'.repeat(60_000),
      toolUses: [{ name: 'giant_tool', input: { query: '🧪'.repeat(100_000), nested: { answer: 'x'.repeat(20_000) } } }],
      images: [{ name: 'giant-image', url: `data:image/png;base64,${'a'.repeat(256 * 1024)}` }],
    },
    { role: 'user', text: 'after giant' },
  ]),
  operations: [
    { type: 'append', messageIndex: 0, source: source(0, 'giant', 'turn-giant') },
    { type: 'update', messageIndex: 0, source: source(1, 'giant-update', 'turn-giant') },
    { type: 'append', messageIndex: 1, source: source(2, 'after-giant') },
  ],
};
const giantPages = assertProjection(giant, 'forward', 500);
assertProjection(giant, 'backward', 500);
const giantItem = giantPages.flatMap((page) => page.items).find((item) => item.provenance.eventIdentity === 'giant');
assert.ok(giantItem);
assert.deepEqual(giantItem.fragmentedFields.map((field) => field.field), ['text', 'thinking', 'tool_input', 'image_url']);
assert.equal(giantItem.message.text, undefined, 'the giant field must not duplicate into the item envelope');
const giantFragments = giantPages.flatMap((page) => page.fragments).filter((fragment) => fragment.itemId === giantItem.itemId);
assert.ok(giantFragments.length > 50, 'the fixture must span several fragment pages');
for (const fragment of [giantFragments[0], giantFragments[Math.floor(giantFragments.length / 2)], giantFragments.at(-1)]) {
  assert.ok(fragment);
  const oneEntry = buildSessionTranscriptPage(giant, identity, { start: fragment.position, limit: 1, maxResponseBytes: MAX_RESPONSE_BYTES });
  assert.equal(oneEntry.fragments[0]?.fragmentId, fragment.fragmentId, 'first/middle/last fragment selectors must be stable');
}

const many = parsedWithAppends(Array.from({ length: 501 }, (_, index) => ({ role: index % 2 ? 'assistant' as const : 'user' as const, text: `message-${index}` })));
const defaultSized = buildSessionTranscriptPage(many, identity, { start: 0, limit: 200, maxResponseBytes: MAX_RESPONSE_BYTES });
assert.equal(defaultSized.items.length, 200, 'the default worker page size is exercised by its resolved 200-item input');
const maxSized = buildSessionTranscriptPage(many, identity, { start: 0, limit: 500, maxResponseBytes: MAX_RESPONSE_BYTES });
assert.equal(maxSized.items.length, 500);
assert.equal(buildSessionTranscriptPage(many, identity, { start: maxSized.nextStart!, limit: 500, maxResponseBytes: MAX_RESPONSE_BYTES }).items.length, 1);
assertProjection(many, 'forward', 500);
assertProjection(many, 'backward', 500);

for (const fileName of [
  's05-a0-comprehensive.expected.json',
  's05-a1-hook-null.expected.json',
  's05-a1-tool-compat.expected.json',
  's05-a2-host-policies.expected.json',
  's05-a2-missing-cwd.expected.json',
]) {
  const expected = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'scripts/fixtures/session-transcripts', fileName), 'utf8')) as { legacyProjection: { messages: CodexParsedTranscriptWithProvenance['messages'] } };
  const frozen = parsedWithAppends(expected.legacyProjection.messages);
  assertProjection(frozen, 'forward', 200);
  assertProjection(frozen, 'backward', 200);
}

console.log('Session transcript page contract verification passed.');

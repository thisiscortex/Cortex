import assert from 'node:assert/strict';
import { fragmentSessionTranscriptPageField, joinSessionTranscriptUtf8Fragments, splitSessionTranscriptUtf8 } from '../lib/session-transcripts/page-fragments';

for (const value of [
  'plain text',
  'emoji 😀 split 日本語',
  JSON.stringify({ tool: { input: '🧪'.repeat(100), nested: { answer: 'x'.repeat(100) } } }),
  `data:image/png;base64,${'a'.repeat(1024)}`,
]) {
  const fragments = splitSessionTranscriptUtf8(value, 17);
  assert.equal(joinSessionTranscriptUtf8Fragments(fragments), value);
  for (const fragment of fragments) assert(Buffer.byteLength(fragment.text, 'utf8') <= 17);
}
assert.throws(() => splitSessionTranscriptUtf8('😀', 3), /code point/);
assert.throws(() => joinSessionTranscriptUtf8Fragments([{ offsetBytes: 1, totalBytes: 1, text: 'x' }]), /contiguous/);
const fieldFragments = fragmentSessionTranscriptPageField('item-1', 'tool_input', '😀'.repeat(20), 8);
assert.equal(joinSessionTranscriptUtf8Fragments(fieldFragments), '😀'.repeat(20));
assert.deepEqual(fieldFragments.map((fragment) => fragment.fragmentId), fieldFragments.map((fragment) => `item-1:tool_input:${fragment.offsetBytes}:${fragment.totalBytes}`));
const indexedFieldFragments = fragmentSessionTranscriptPageField('item-1', 'image_url', '😀'.repeat(20), 8, 3);
assert.equal(joinSessionTranscriptUtf8Fragments(indexedFieldFragments), '😀'.repeat(20));
assert.ok(indexedFieldFragments.every((fragment) => fragment.fieldIndex === 3));
assert.deepEqual(indexedFieldFragments.map((fragment) => fragment.fragmentId), indexedFieldFragments.map((fragment) => `item-1:image_url:3:${fragment.offsetBytes}:${fragment.totalBytes}`));
console.log('Session transcript page fragments verification passed.');

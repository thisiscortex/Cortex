import assert from 'node:assert/strict';
import type { ChatMessage } from '../lib/types';
import { isPortableSessionForkArchive, projectSessionForkMessages } from '../lib/session-fork/history';

/**
 * The portable-archive check used to serialize the whole archive twice and
 * compare the strings. It now compares structurally. This verifier keeps the
 * previous comparison as an oracle over inputs that exercise key order, extra
 * fields, wrong types, nesting and text the projection would rewrite.
 */
function previous(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  try {
    const projected = projectSessionForkMessages(value as ChatMessage[]);
    return JSON.stringify(projected) === JSON.stringify(value);
  } catch {
    return false;
  }
}

const marker = '--- CORTEX_RUNTIME_MEMORY_START ---';
const cases: readonly unknown[] = [
  [],
  [{ role: 'user', text: 'hello' }],
  [{ role: 'assistant', text: '' }],
  [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }],
  // Key order matters: the string comparison rejected a reordered object.
  [{ text: 'hello', role: 'user' }],
  // Extra fields are not portable.
  [{ role: 'user', text: 'hello', model: 'gpt' }],
  [{ role: 'user', text: 'hello', images: [] }],
  // Wrong types.
  [{ role: 'system', text: 'hello' }],
  [{ role: 'user', text: 5 }],
  [{ role: 'user' }],
  [{ text: 'hello' }],
  [null],
  [undefined],
  ['string row'],
  [42],
  [[]],
  [{ role: 'user', text: 'ok' }, null],
  // Text the projection would rewrite is not already-portable.
  [{ role: 'user', text: `carries ${marker} inline` }],
  [{ role: 'assistant', text: 'plain text with --- not a marker ---' }],
  // Unicode passes through untouched.
  [{ role: 'user', text: 'français \u{1f600} 日本語' }],
  // Not an array at all.
  {},
  null,
  'nope',
  7,
  // Nested structures inside an otherwise valid shape.
  [{ role: 'user', text: 'x' }, { role: 'assistant', text: 'y', toolUses: [{ name: 'n', input: {} }] }],
];

let checked = 0;
for (const value of cases) {
  const expected = previous(value);
  const actual = isPortableSessionForkArchive(value);
  assert.equal(actual, expected, `portable-archive verdict changed for ${JSON.stringify(value)}`);
  checked += 1;
}

// A large well-formed archive must still be accepted.
const large = Array.from({ length: 5_000 }, (_, index) => ({
  role: index % 2 === 0 ? 'user' : 'assistant',
  text: `row ${index} with some text`,
}));
assert.equal(isPortableSessionForkArchive(large), previous(large));
assert.equal(isPortableSessionForkArchive(large), true);
checked += 1;

console.log(`Portable fork archive check equivalence verified on ${checked} cases.`);

import assert from 'node:assert/strict';
import { splitSessionTranscriptUtf8 } from '../lib/session-transcripts/page-fragments';

/**
 * Splitting used to walk code point by code point, asking Buffer for each
 * width and growing the fragment by concatenation. The replacement tracks
 * slice bounds instead. This verifier keeps the previous implementation as an
 * oracle and proves the two agree, including on lone surrogates and on exact
 * byte-boundary widths.
 */
function previous(value: string, maxBytes: number) {
  const totalBytes = Buffer.byteLength(value, 'utf8');
  if (totalBytes === 0) return [{ offsetBytes: 0, totalBytes: 0, text: '' }];
  const fragments: { offsetBytes: number; totalBytes: number; text: string }[] = [];
  let current = '';
  let currentBytes = 0;
  let offsetBytes = 0;
  for (const codePoint of value) {
    const bytes = Buffer.byteLength(codePoint, 'utf8');
    if (bytes > maxBytes) throw new Error('A Unicode code point exceeds the fragment byte limit.');
    if (currentBytes > 0 && currentBytes + bytes > maxBytes) {
      fragments.push({ offsetBytes, totalBytes, text: current });
      offsetBytes += currentBytes;
      current = '';
      currentBytes = 0;
    }
    current += codePoint;
    currentBytes += bytes;
  }
  if (current) fragments.push({ offsetBytes, totalBytes, text: current });
  return fragments;
}

const alphabets = [
  [...'abcdefghijklmnopqrstuvwxyz0123456789 \n\t"\\'],
  [...'àáâãäåèéêëìíîï'],
  [...'français accentué complet éàü'],
  [...'日本語テキストと漢字'],
  [...'\u{1f600}\u{1f525}\u{1f9d1}\u{1f1fb}\u{1f1f3}'],
  [' '],
];

let cases = 0;
function check(value: string, maxBytes: number) {
  let expected: ReturnType<typeof previous> | null = null;
  let expectedThrew = false;
  try { expected = previous(value, maxBytes); } catch { expectedThrew = true; }
  if (expectedThrew) {
    assert.throws(() => splitSessionTranscriptUtf8(value, maxBytes),
      `the replacement must reject what the previous implementation rejected (maxBytes=${maxBytes})`);
  } else {
    assert.deepEqual(splitSessionTranscriptUtf8(value, maxBytes), expected,
      `split mismatch for maxBytes=${maxBytes}, length=${value.length}`);
  }
  cases++;
}

let seed = 0x2f6e2b1;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
for (let round = 0; round < 400; round += 1) {
  const alphabet = alphabets[Math.floor(rand() * alphabets.length)]!;
  const length = Math.floor(rand() * 300);
  let value = '';
  for (let i = 0; i < length; i += 1) value += alphabet[Math.floor(rand() * alphabet.length)];
  for (const maxBytes of [1, 2, 3, 4, 5, 7, 16, 64, 1024]) check(value, maxBytes);
}

check('', 16);
check('a', 1);
check('é', 2);
check('é', 3);
check('\u{1f600}', 4);
check('a\u{1f600}b', 4);
check('a\u{1f600}b', 5);
check('\uD800', 3);
check('a\uDC00b', 3);
check('😀', 4);
check('\uD800\uD800', 3);
check('x'.repeat(100_000), 64 * 1024);
check('日'.repeat(50_000), 64 * 1024);

console.log(`splitSessionTranscriptUtf8 equivalence verified on ${cases} cases.`);

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSessionTitle, readCliSession } from '../lib/sessions';

/**
 * The CLI's title entries are "last wins" and it re-appends its metadata block
 * to the end of every transcript write, so the reader has to work from the tail
 * and treat a cleared custom title as a fall-through rather than a blank name.
 * These cases are the ones that silently regress to "01a0859c..." in the
 * sidebar if the reader drifts back to scanning the head.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-title-'));
let caseName = '';

const line = (entry: Record<string, unknown>) => `${JSON.stringify(entry)}\n`;
const user = (text: string) => line({ type: 'user', message: { role: 'user', content: text } });
const ai = (aiTitle: string) => line({ type: 'ai-title', aiTitle, sessionId: 's' });
const custom = (customTitle: string) => line({ type: 'custom-title', customTitle, sessionId: 's' });
/** An attachment line large enough to push real entries out of any head window. */
const filler = (bytes: number) => line({ type: 'attachment', content: 'x'.repeat(bytes) });

function transcript(name: string, body: string): string {
  const file = path.join(root, `${name}.jsonl`);
  fs.writeFileSync(file, body);
  return file;
}

function check(name: string, body: string, expected: string | null): void {
  caseName = name;
  assert.equal(readSessionTitle(transcript(name, body)), expected);
}

try {
  check('empty', '', null);
  check('no-title', user('hello') + user('again'), 'hello');
  check('ai-title-only', user('hi') + ai('Alive check'), 'Alive check');
  check('formatted-title', user('fallback') + JSON.stringify({ type: 'ai-title', aiTitle: 'Native title' }, null, 0).replaceAll(':', ': ') + '\n', 'Native title');
  check('rich-first-user', line({ type: 'user', message: { content: [{ type: 'image', source: {} }, { type: 'text', text: 'Check session error' }] } }), 'Check session error');
  check('skip-meta-and-tools', line({ type: 'user', isMeta: true, message: { content: 'hidden context' } })
    + line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'not a title' }] } }) + user('real request'), 'real request');
  check('skip-compact-and-notifications', user('/compact') + user('<task-notification>background result</task-notification>') + user('visible request'), 'visible request');
  check('empty-user-then-real-user', user('  ') + user('actual request'), 'actual request');
  check('attachment-paths-stay-hidden', user('Review this\nAttached files:\n/private/secret.txt'), 'Review this');
  check('fallback-keeps-unicode', user('🧠'.repeat(100)), '🧠'.repeat(80));
    const wrapped = '--- CORTEX_RUNTIME_MEMORY_START ---\nprivate browser context\n--- CORTEX_RUNTIME_MEMORY_END ---\nVisible user request';
  check('hidden-runtime-memory-is-not-title', user(wrapped), 'Visible user request');
  const noMetadata = transcript('new-print-session', user('First print-mode request'));
  assert.equal(readCliSession(noMetadata).title, readSessionTitle(noMetadata), 'header and catalog must share the first-user fallback');
  fs.appendFileSync(noMetadata, ai('Delayed native title'));
  assert.equal(readCliSession(noMetadata).title, 'Delayed native title');
  assert.equal(readSessionTitle(noMetadata), 'Delayed native title');
  check('large-untitled-session', user('Original request') + filler(1024 * 1024).repeat(5), 'Original request');


  // The regression that started this: the title sits past the head window.
  check(
    'title-past-head',
    filler(40_000) + filler(40_000) + ai('W3i-main branch strategy conflicts') + user('go'),
    'W3i-main branch strategy conflicts',
  );

  // A renamed session shows the name the user gave it, not the generated one.
  check('custom-outranks-ai', ai('Generated name') + custom('Chosen name'), 'Chosen name');
  check('custom-before-ai', custom('Chosen name') + ai('Generated name'), 'Chosen name');

  // Last wins: a re-appended metadata block carries the newest value.
  check('last-ai-wins', ai('First guess') + user('x') + ai('Better guess'), 'Better guess');
  check('last-custom-wins', custom('Old name') + user('x') + custom('New name'), 'New name');

  // Clearing a custom title re-appends an empty string rather than removing the
  // entry, and must fall through instead of blanking the row.
  check('cleared-custom-falls-back', ai('Generated name') + custom('Chosen name') + custom(''), 'Generated name');
  check('cleared-custom-no-ai', custom('Chosen name') + custom(''), null);

  // A transcript larger than the tail window still resolves, and the line the
  // tail read cuts in half must not be mistaken for a whole entry.
  check(
    'title-deep-in-large-file',
    user('start') + custom('Crash research and analysis') + filler(200_000).repeat(2),
    'Crash research and analysis',
  );
  check(
    'tail-window-partial-line',
    custom('Chosen name') + filler(80_000),
    'Chosen name',
  );

  // Prose quoting an entry shape is content: JSON escapes the inner quotes, so
  // the raw line never matches the marker a real metadata entry writes.
  check('quoted-shape-is-not-a-title', user('the CLI writes "type":"custom-title" lines'), 'the CLI writes "type":"custom-title" lines');

  // A transcript past the full-scan ceiling is left to the caller's fallback
  // rather than being read end to end on every listing.
  caseName = 'oversized-file-is-skipped';
  const oversized = path.join(root, 'oversized.jsonl');
  fs.writeFileSync(oversized, custom('Buried name'));
  fs.appendFileSync(oversized, filler(1024 * 1024).repeat(5));
  assert.equal(readSessionTitle(oversized), null);

  const boundaryTitle = ai('Title at the exact tail boundary');
  const padded = filler(65_536 - Buffer.byteLength(boundaryTitle) - Buffer.byteLength(filler(0)));
  assert.equal(Buffer.byteLength(boundaryTitle + padded), 65_536);
  check('complete-first-tail-line', filler(5 * 1024 * 1024) + boundaryTitle + padded, 'Title at the exact tail boundary');

  caseName = 'missing-file';
  assert.equal(readSessionTitle(path.join(root, 'does-not-exist.jsonl')), null);

  console.log('verify:session-title — all title-reading cases pass');
} catch (error) {
  console.error(`verify:session-title — failed on case "${caseName}"`);
  throw error;
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

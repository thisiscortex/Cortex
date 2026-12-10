import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  moveSessionPin,
  pruneSessionPins,
  readSessionPins,
  SessionPinError,
  setSessionPinned,
} from '@/lib/session-pins';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-pins-'));
const file = path.join(root, 'session-pins.json');
const ids = (pins: { slug: string; sessionId: string }[]) => pins.map((pin) => `${pin.slug}/${pin.sessionId}`);

try {
  assert.deepEqual(readSessionPins('codex', file), [], 'missing store reads as empty');

  // Codex order semantics: new pins append, re-pinning is a no-op, unpin removes.
  setSessionPinned('codex', '-a', 's1', true, file);
  setSessionPinned('codex', '-b', 's2', true, file);
  setSessionPinned('codex', '-a', 's3', true, file);
  assert.deepEqual(ids(setSessionPinned('codex', '-a', 's1', true, file)), ['-a/s1', '-b/s2', '-a/s3']);
  setSessionPinned('claude', '-a', 's1', true, file);
  assert.deepEqual(ids(readSessionPins('claude', file)), ['-a/s1'], 'pins are per provider');

  // Reorder before a target, and to the end.
  assert.deepEqual(ids(moveSessionPin('codex', '-a', 's3', { slug: '-a', sessionId: 's1' }, file)), ['-a/s3', '-a/s1', '-b/s2']);
  assert.deepEqual(ids(moveSessionPin('codex', '-a', 's3', null, file)), ['-a/s1', '-b/s2', '-a/s3']);
  assert.throws(() => moveSessionPin('codex', '-z', 'nope', null, file), SessionPinError);
  assert.throws(() => moveSessionPin('codex', '-a', 's1', { slug: '-z', sessionId: 'nope' }, file), SessionPinError);

  assert.deepEqual(ids(setSessionPinned('codex', '-b', 's2', false, file)), ['-a/s1', '-a/s3']);

  // Input validation.
  assert.throws(() => setSessionPinned('codex', '', 's1', true, file), SessionPinError);
  assert.throws(() => setSessionPinned('codex', '-a', 'bad\nid', true, file), SessionPinError);

  // Deletion pruning: one session, then a whole project, never another provider.
  pruneSessionPins('codex', '-a', ['s1'], file);
  assert.deepEqual(ids(readSessionPins('codex', file)), ['-a/s3']);
  pruneSessionPins('codex', '-a', 'all', file);
  assert.deepEqual(readSessionPins('codex', file), []);
  assert.deepEqual(ids(readSessionPins('claude', file)), ['-a/s1']);

  // Corrupt or foreign-schema state reads as empty and is recoverable.
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(readSessionPins('claude', file), []);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, pins: [{ provider: 'codex', slug: '-a', sessionId: 's1', pinnedAt: 1 }, { junk: true }] }));
  assert.deepEqual(ids(readSessionPins('codex', file)), ['-a/s1'], 'invalid entries are dropped');
  setSessionPinned('codex', '-a', 's2', true, file);
  assert.deepEqual(ids(readSessionPins('codex', file)), ['-a/s1', '-a/s2']);

  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o077, 0, 'pin store is owner-only');
  }

  console.log('session pins: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

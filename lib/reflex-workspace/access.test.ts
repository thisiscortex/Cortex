import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readReflexAccess, setReflexSources } from './access';

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-access-')), 'reflex-access.json');

test('nothing is connected until the owner sets it', () => {
  assert.deepEqual(readReflexAccess(file()), { sources: {} });
});

test('event sources are saved per workspace, and an empty list removes them', () => {
  const target = file();
  // Numbers saved by an older version are ignored and dropped on the next write.
  fs.writeFileSync(target, JSON.stringify({ trustedNumbers: ['+14155550123'] }));
  setReflexSources('b', { events: ['whatsapp-call'], details: false }, target);
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { sources: { b: { events: ['whatsapp-call'], details: false } } });
  setReflexSources('b', { events: [], details: false }, target);
  assert.deepEqual(readReflexAccess(target).sources, {});
});

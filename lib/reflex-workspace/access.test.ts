import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readReflexAccess, reflexLevel, workspacesFor, writeReflexAccess, setReflexSources } from './access';
import type { ReflexWorkspaceRecord } from './store';

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-access-')), 'reflex-access.json');

test('nobody is trusted and nothing is public until the owner says so', () => {
  const empty = readReflexAccess(file());
  assert.deepEqual(empty, { trustedNumbers: [], publicWorkspaces: [], sources: {} });
  assert.equal(reflexLevel('callbot', '+14155550123', empty), 'public');
});

test('several trusted numbers, normalised, and only on channels that identify the sender', () => {
  const target = file();
  const access = writeReflexAccess({ trustedNumbers: ['+1 (415) 555-0123', '0084901234567', ''] }, target);
  assert.deepEqual(access.trustedNumbers, ['+14155550123', '+84901234567']);
  assert.deepEqual(readReflexAccess(target), access);
  assert.equal(reflexLevel('callbot', '+84901234567', access), 'trusted');
  assert.equal(reflexLevel('whatsapp', '+1 415 555 0123', access), 'trusted');
  // Caller ID on a phone line can be forged.
  assert.equal(reflexLevel('call-assistant', '+14155550123', access), 'public');
  assert.equal(reflexLevel('something-else', '+14155550123', access), 'public');
  assert.equal(reflexLevel('callbot', '+14155550124', access), 'public');
  assert.equal(reflexLevel('callbot', '4155550123', access), 'public');
});

test('a bad number refuses the whole change', () => {
  const target = file();
  writeReflexAccess({ trustedNumbers: ['+14155550123'] }, target);
  assert.throws(() => writeReflexAccess({ trustedNumbers: ['+84901234567', '0901234567'] }, target), /international/);
  assert.deepEqual(readReflexAccess(target).trustedNumbers, ['+14155550123']);
});

test('the public sees only workspaces marked public', () => {
  const workspaces = [{ id: 'a' }, { id: 'b' }] as ReflexWorkspaceRecord[];
  const access = { trustedNumbers: [], publicWorkspaces: ['b'] };
  assert.deepEqual(workspacesFor('public', workspaces, access).map((item) => item.id), ['b']);
  assert.equal(workspacesFor('trusted', workspaces, access).length, 2);
});

test('setting event sources keeps numbers and public workspaces, and an empty list removes them', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-sources-')), 'access.json');
  writeReflexAccess({ trustedNumbers: ['+14155550123'], publicWorkspaces: ['a'] }, file);
  setReflexSources('b', { events: ['whatsapp-call'], details: false }, file);
  assert.deepEqual(readReflexAccess(file), { trustedNumbers: ['+14155550123'], publicWorkspaces: ['a'], sources: { b: { events: ['whatsapp-call'], details: false } } });
  setReflexSources('b', { events: [], details: false }, file);
  assert.deepEqual(readReflexAccess(file).sources, {});
});

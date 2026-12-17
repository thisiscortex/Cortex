import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { GUARD_RUNNING, GUARD_STOPPED, GUARD_TAKEOVER, guardRefusalMessage, readGuardState, writeGuardState } from './guard-state.mjs';

const MAX_AGE = 10 * 60 * 1000;

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-state-'));
  return path.join(dir, 'computer-control.stop');
}

test('missing file means running', () => {
  assert.deepEqual(readGuardState(tmpFile(), MAX_AGE), { state: GUARD_RUNNING, reason: '' });
});

test('fresh plain stop means stopped', () => {
  const file = tmpFile();
  writeGuardState(file, GUARD_STOPPED, 'user stop', 's1');
  assert.deepEqual(readGuardState(file, MAX_AGE), { state: GUARD_STOPPED, reason: 'user stop' });
});

test('fresh takeover state refuses with handback', () => {
  const file = tmpFile();
  writeGuardState(file, GUARD_TAKEOVER, 'human driving', 's1');
  const guard = readGuardState(file, MAX_AGE);
  assert.equal(guard.state, GUARD_TAKEOVER);
  assert.match(guardRefusalMessage(guard), /REFUSED/);
  assert.match(guardRefusalMessage(guard), /handback/);
  assert.match(guardRefusalMessage(guard), /human driving/);
});

test('stale file means running again', () => {
  const file = tmpFile();
  writeGuardState(file, GUARD_TAKEOVER, 'old', 's1');
  const past = new Date(Date.now() - MAX_AGE - 1000);
  fs.utimesSync(file, past, past);
  assert.deepEqual(readGuardState(file, MAX_AGE), { state: GUARD_RUNNING, reason: '' });
});

test('stopped refusal keeps the legacy message', () => {
  assert.equal(
    guardRefusalMessage({ state: GUARD_STOPPED, reason: 'x' }),
    'computer-control is stopped for this session',
  );
});

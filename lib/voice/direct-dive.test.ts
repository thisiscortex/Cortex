import assert from 'node:assert/strict';
import test from 'node:test';

import { directDiveEnabled, directDiveRefusal, directDiveResult } from './direct-dive';

test('direct dive is on by default and only runs without approval cards', () => {
  assert.equal(directDiveEnabled({}), true);
  assert.equal(directDiveEnabled({ CORTEX_VOICE_DIRECT_DIVE: '0' }), false);
  assert.match(directDiveRefusal({ computerControl: true, approvalsSkipped: true, otherBackend: true }), /execute_task/);
  assert.ok(directDiveRefusal({ computerControl: false, approvalsSkipped: true }));
  assert.ok(directDiveRefusal({ computerControl: true, approvalsSkipped: false }));
  assert.equal(directDiveRefusal({ computerControl: true, approvalsSkipped: true }), '');
  assert.match(directDiveRefusal({ computerControl: true, approvalsSkipped: true, unsavedChat: true }), /execute_task/);
});

test('only a confirmed outcome is reported as completed', () => {
  const reply = (body: unknown) => directDiveResult({ content: [{ text: JSON.stringify(body) }] });
  assert.equal(reply({ outcome: 'done', report: 'typed' }).status, 'completed');
  assert.equal(reply({ outcome: 'unconfirmed' }).status, 'unconfirmed');
  assert.equal(reply({ outcome: 'done', report: 'already there', actions: 0 }).status, 'unconfirmed');
  const seen = { content: [{ text: JSON.stringify({ outcome: 'done', report: 'a mountain', actions: 0 }) }] };
  assert.deepEqual(directDiveResult(seen, true), { status: 'completed', summary: 'a mountain' });
  assert.equal(directDiveResult(seen).status, 'unconfirmed');
  assert.equal(directDiveResult({ content: [{ text: JSON.stringify({ outcome: 'done', actions: 0 }) }] }, true).status, 'unconfirmed');
  assert.equal(directDiveResult({ isError: true, content: [{ text: 'boom' }] }).status, 'failed');
});

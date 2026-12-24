import assert from 'node:assert/strict';
import test from 'node:test';

import { DirectDiveLane, directDiveEnabled, directDiveRefusal, directDiveResult } from './direct-dive';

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

test('screen tasks run one at a time, and stop drops the waiting ones', async () => {
  const lane = new DirectDiveLane();
  const order: string[] = [];
  let release = () => {};
  let stopped = false;
  const first = lane.run('draw', 1, lane.stops, async (onStop) => {
    onStop(() => { stopped = true; });
    await new Promise<void>((done) => { release = done; });
    order.push('draw');
    return { status: 'completed', summary: 'drawn' };
  });
  const again = lane.run('draw', 1, lane.stops, async () => { throw new Error('ran twice'); });
  const next = lane.run('recolor', 1, lane.stops, async () => { order.push('recolor'); return { status: 'completed', summary: 'red' }; });
  await new Promise((done) => setImmediate(done));
  assert.equal(lane.status()?.activity, 'draw');
  assert.equal(lane.status()?.queued, 1);
  assert.equal(lane.stop(), true);
  assert.equal(stopped, true);
  release();
  assert.equal(await again, await first);
  assert.equal((await next).status, 'cancelled');
  assert.deepEqual(order, ['draw']);
  await lane.whenIdle();
  assert.equal(lane.status(), null);
  assert.equal(lane.stop(), false);
});

test('an old utterance never acts twice, and a follow-up never hides a failure', async () => {
  const lane = new DirectDiveLane();
  let runs = 0;
  const run = (request: string, turn: number, status: string) => (
    lane.run(request, turn, lane.stops, async () => { runs += 1; return { status, summary: status }; })
  );
  const first = run('count to sixty', 6, 'failed');
  const next = run('add a word', 7, 'completed');
  assert.equal((await first).status, 'failed');
  assert.equal((await next).status, 'failed');
  assert.match((await next).summary, /count to sixty.*NOT completed/);
  await lane.whenIdle();
  assert.equal((await run('add a word', 7, 'completed')).status, 'already_done');
  assert.equal(runs, 2);
  assert.equal((await run('add a word', 8, 'completed')).status, 'completed');
});

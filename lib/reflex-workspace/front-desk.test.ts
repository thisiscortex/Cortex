import assert from 'node:assert/strict';
import test from 'node:test';
import { frontDesk } from './front-desk';

const entry = { workspace: { id: 'a', name: 'Desk' }, fields: [{ name: 'question', type: 'text' }] } as any;

test('with nothing public the receptionist is unchanged', () => {
  assert.equal(frontDesk(() => []), null);
  assert.equal(frontDesk(() => { throw new Error('unreadable'); }), null);
});

test('it keeps the result tool, adds one, and asks only what is still public', async () => {
  let offered = [entry];
  const asked: unknown[] = [];
  const desk = frontDesk(() => offered, async (workspace, sender, fields) => {
    asked.push([workspace.id, sender, fields]);
    return 'Open until 5.';
  })!;
  assert.deepEqual((desk.dynamicTools[0] as any).tools.map((tool: any) => tool.name), ['complete_call', 'ask_front_desk']);
  assert.equal((await desk.answer('s1', { number: 2, fields: {} })).status, 'failed');
  assert.deepEqual(await desk.answer('s1', { number: 1, fields: { question: 'hi' } }), { status: 'answered', reply: 'Open until 5.' });
  assert.deepEqual(asked, [['a', 'call-assistant:s1', { question: 'hi' }]]);
  offered = [];
  assert.equal((await desk.answer('s1', { number: 1, fields: {} })).status, 'failed');
});

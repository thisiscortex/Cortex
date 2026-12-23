import assert from 'node:assert/strict';
import test from 'node:test';

import { screenActionFromEntry } from './screen-action';

test('maps transcript commands to short UI steps', () => {
  const step = (command: unknown) => screenActionFromEntry({ type: 'command', command });
  assert.deepEqual(step({ type: 'computer.move', x: { absolute: 409 }, y: { absolute: 284 } }), { kind: 'move', detail: '409, 284' });
  assert.deepEqual(step({ type: 'computer.click', button: 'left' }), { kind: 'click', detail: 'left' });
  assert.equal(step({ type: 'computer.text', text: 'a'.repeat(50) })?.detail.length, 28);
  assert.equal(step({ type: 'computer.press', character: 'n' })?.detail, 'n');
  assert.equal(step({ type: 'computer.sleep', ms: 2000 }), null);
  assert.equal(screenActionFromEntry({ type: 'end', outcome: 'unconfirmed' })?.kind, 'failed');
});

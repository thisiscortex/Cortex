const test = require('node:test');
const assert = require('node:assert/strict');
const { createTypingIndicator } = require('./typing');

test('typing is renewed until the turn ends, and a failing chat is ignored', async () => {
  const calls = [];
  const typing = createTypingIndicator({
    sendStateTyping: async () => { calls.push('typing'); throw new Error('page closed'); },
    clearState: () => { calls.push('clear'); },
  }, { renewMs: 10 });
  typing.stop();
  assert.deepEqual(calls, [], 'a turn that never started shows nothing');
  typing.start();
  typing.start();
  await new Promise((resolve) => setTimeout(resolve, 35));
  typing.stop();
  const shown = calls.filter((call) => call === 'typing').length;
  assert.ok(shown >= 3);
  assert.equal(calls.at(-1), 'clear');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(calls.filter((call) => call === 'typing').length, shown, 'nothing after stop');
  createTypingIndicator(null).start();
});

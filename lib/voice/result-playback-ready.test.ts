import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ResultPlaybackReady } from './result-playback-ready';

test('playback is registered before publication, including immediate acknowledgement', async () => {
  const abort = new AbortController();
  const ready = new ResultPlaybackReady(abort.signal);
  let token = '';
  assert.equal(await ready.wait(value => { token = value; assert.equal(ready.acknowledge(value), true); }), true);
  assert.equal(ready.acknowledge(token), false, 'one-use control nonce');
});

test('acknowledgements are scoped to their call and teardown releases pending waits', async () => {
  const a = new AbortController();
  const b = new AbortController();
  const one = new ResultPlaybackReady(a.signal);
  const two = new ResultPlaybackReady(b.signal);
  let token = '';
  const pending = one.wait(value => { token = value; });
  assert.equal(two.acknowledge(token), false);
  a.abort();
  assert.equal(await pending, false);
  assert.equal(one.acknowledge(token), false);
  let published = false;
  assert.equal(await one.wait(() => { published = true; }), false);
  assert.equal(published, false);
});

test('expired control delivery and failed publication do not hang provider results', async () => {
  const abort = new AbortController();
  const ready = new ResultPlaybackReady(abort.signal, 20);
  let token = '';
  const keepAlive = setTimeout(() => {}, 500);
  try {
    assert.equal(await ready.wait(value => { token = value; }), false);
    assert.equal(ready.acknowledge(token), false);
    assert.equal(await ready.wait(() => { throw new Error('Consumer closed'); }), false);
  } finally { clearTimeout(keepAlive); abort.abort(); }
});

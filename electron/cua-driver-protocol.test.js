'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  CuaSessionRegistry,
  CuaDriverProtocolError,
  validateCallRequest,
  redactForLog,
  assertBoundedJsonSize,
} = require('./cua-driver-protocol.js');

test('validateCallRequest accepts every read action and rejects unknown fields/actions', () => {
  for (const action of ['status', 'doctor', 'permissions', 'list_apps', 'list_windows', 'wait']) {
    assert.deepEqual(validateCallRequest({ action }), { action, mode: null, timeoutMs: 10000 });
  }
  assert.deepEqual(validateCallRequest({ action: 'capture', mode: 'vision', pid: 42, windowId: 7 }), { action: 'capture', mode: 'vision', timeoutMs: 10000, pid: 42, windowId: 7 });
  assert.throws(() => validateCallRequest({ action: 'capture', mode: 'vision' }), CuaDriverProtocolError);
  assert.deepEqual(validateCallRequest({ action: 'capture', mode: 'ax', pid: 42, windowId: 7 }), { action: 'capture', mode: 'ax', timeoutMs: 10000, pid: 42, windowId: 7 });
  assert.throws(() => validateCallRequest({ action: 'capture', mode: 'ax' }), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'click' }), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'capture', mode: 'nonsense' }), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'wait', extra: 1 }), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'wait', timeoutMs: 999999 }), CuaDriverProtocolError);
});

test('validateCallRequest fails closed on every mutating action when mutation is not explicitly enabled', () => {
  for (const request of [
    { action: 'click', x: 1, y: 1 },
    { action: 'type', text: 'hi' },
    { action: 'key', keyCombo: 'cmd+a' },
    { action: 'scroll', x: 1, y: 1, amount: 10 },
    { action: 'drag', fromX: 1, fromY: 2, toX: 3, toY: 4 },
  ]) {
    assert.throws(() => validateCallRequest(request), (error) => {
      assert.equal(error.code, 'mutation_disabled');
      return true;
    });
    // Still refused with an explicit mutationEnabled: false -- the default
    // above must not be an accident of a missing option.
    assert.throws(() => validateCallRequest(request, { mutationEnabled: false }), (error) => {
      assert.equal(error.code, 'mutation_disabled');
      return true;
    });
  }
});

test('validateCallRequest accepts a well-formed mutating action once mutation is enabled', () => {
  const target = { pid: 42, windowId: 7 };
  assert.deepEqual(
    validateCallRequest({ action: 'click', ...target, x: 12, y: 34 }, { mutationEnabled: true }),
    { action: 'click', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, x: 12, y: 34, button: 'left', count: 1 },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'click', ...target, x: 12, y: 34, button: 'right', count: 2 }, { mutationEnabled: true }),
    { action: 'click', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, x: 12, y: 34, button: 'right', count: 2 },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'click', ...target, elementToken: 's00000001:3' }, { mutationEnabled: true }),
    { action: 'click', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, elementToken: 's00000001:3', button: 'left', count: 1 },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'scroll', ...target, x: 5, y: 6, amount: -3 }, { mutationEnabled: true }),
    { action: 'scroll', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, x: 5, y: 6, amount: -3, axis: 'vertical' },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'type', ...target, text: 'hello world' }, { mutationEnabled: true }),
    { action: 'type', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, text: 'hello world' },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'type', ...target, elementToken: 's00000001:4', text: 'targeted' }, { mutationEnabled: true }),
    { action: 'type', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, elementToken: 's00000001:4', text: 'targeted' },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'key', ...target, keyCombo: 'cmd+s' }, { mutationEnabled: true }),
    { action: 'key', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, keyCombo: 'cmd+s' },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'scroll', ...target, elementToken: 's00000001:4', amount: 8 }, { mutationEnabled: true }),
    { action: 'scroll', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, elementToken: 's00000001:4', amount: 8, axis: 'vertical' },
  );
  assert.deepEqual(
    validateCallRequest({ action: 'drag', ...target, fromX: 10, fromY: 20, toX: 90, toY: 120 }, { mutationEnabled: true }),
    { action: 'drag', mode: null, timeoutMs: 10000, deliveryMode: 'foreground', ...target, fromX: 10, fromY: 20, toX: 90, toY: 120, durationMs: 500, steps: 20, button: 'left' },
  );
  assert.equal(
    validateCallRequest({ action: 'key', ...target, keyCombo: 'cmd+s', deliveryMode: 'background' }, { mutationEnabled: true }).deliveryMode,
    'foreground',
    'legacy background requests are normalized to the focus-visible invariant',
  );
});

test('validateCallRequest rejects malformed mutating args even when mutation is enabled', () => {
  const opts = { mutationEnabled: true };
  assert.throws(() => validateCallRequest({ action: 'click' }, opts), CuaDriverProtocolError); // missing x/y
  assert.throws(() => validateCallRequest({ action: 'click', x: 1, y: 1, button: 'nonsense' }, opts), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'click', x: 1, y: 1, count: 3 }, opts), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'scroll', x: 1, y: 1 }, opts), CuaDriverProtocolError); // missing amount
  assert.throws(() => validateCallRequest({ action: 'scroll', x: 1, y: 1, amount: 1, axis: 'diagonal' }, opts), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'type' }, opts), CuaDriverProtocolError); // missing text
  assert.throws(() => validateCallRequest({ action: 'type', text: 'x'.repeat(5000) }, opts), CuaDriverProtocolError); // over the byte cap
  assert.throws(() => validateCallRequest({ action: 'key' }, opts), CuaDriverProtocolError); // missing keyCombo
  assert.throws(() => validateCallRequest({ action: 'click', x: Infinity, y: 1 }, opts), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'click', pid: 1, windowId: 2, elementToken: '' }, opts), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'drag', pid: 1, windowId: 2, fromX: 1, fromY: 2, toX: 3 }, opts), CuaDriverProtocolError);
  assert.throws(() => validateCallRequest({ action: 'drag', pid: 1, windowId: 2, fromX: 1, fromY: 2, toX: 3, toY: 4, steps: 0 }, opts), CuaDriverProtocolError);
});

test('redactForLog never carries string content, only lengths', () => {
  const text = 'super secret window title';
  const redacted = redactForLog('capture', { text, mode: 'ax' });
  assert.equal(redacted.text, `<redacted:${text.length}b>`);
  assert.equal(redacted.mode, '<redacted:2b>');
  assert.ok(!JSON.stringify(redacted).includes('secret'));
});

test('assertBoundedJsonSize rejects oversized payloads', () => {
  assert.throws(() => assertBoundedJsonSize({ big: 'x'.repeat(1000) }, 100, 'thing'), /thing/);
  assertBoundedJsonSize({ small: 1 }, 1000, 'thing'); // does not throw
});

test('CuaSessionRegistry: LRU evicts the least-recently-used idle entry when full', async () => {
  const disposed = [];
  const registry = new CuaSessionRegistry({
    createClient: async (key) => ({ key }),
    disposeClient: async (client) => { disposed.push(client.key); },
    maxClients: 2,
  });
  await registry.call('a', async (c) => c.key);
  await registry.call('b', async (c) => c.key);
  await registry.call('c', async (c) => c.key);
  assert.equal(registry.size(), 2);
  assert.deepEqual(disposed, ['a']);
  assert.equal(registry.has('a'), false);
  assert.equal(registry.has('b'), true);
  assert.equal(registry.has('c'), true);
});

test('CuaSessionRegistry: a full registry of busy sessions fails loudly rather than evicting one', async () => {
  const registry = new CuaSessionRegistry({ createClient: async (key) => ({ key }), disposeClient: async () => {}, maxClients: 1 });
  let releaseFirst;
  const first = registry.call('a', () => new Promise((resolve) => { releaseFirst = resolve; }));
  await new Promise((resolve) => setTimeout(resolve, 10)); // let 'a' become in-flight
  await assert.rejects(registry.call('b', async (c) => c.key), (error) => {
    assert.equal(error.code, 'sessions_exhausted');
    return true;
  });
  releaseFirst('a-done');
  assert.equal(await first, 'a-done');
});

test('CuaSessionRegistry: two concurrent calls for the same brand-new key share one client', async () => {
  let createCount = 0;
  const registry = new CuaSessionRegistry({
    createClient: async (key) => { createCount += 1; return { key }; },
    disposeClient: async () => {},
  });
  const [r1, r2] = await Promise.all([
    registry.call('fresh', async (c) => c.key),
    registry.call('fresh', async (c) => c.key),
  ]);
  assert.equal(createCount, 1);
  assert.equal(r1, 'fresh');
  assert.equal(r2, 'fresh');
});

test('CuaSessionRegistry: calls on the same key are serialized, never interleaved', async () => {
  const registry = new CuaSessionRegistry({ createClient: async (key) => ({ key }), disposeClient: async () => {} });
  const order = [];
  const p1 = registry.call('x', async () => {
    order.push('1-start');
    await new Promise((resolve) => setTimeout(resolve, 20));
    order.push('1-end');
    return 1;
  });
  const p2 = registry.call('x', async () => {
    order.push('2-start');
    return 2;
  });
  const results = await Promise.all([p1, p2]);
  assert.deepEqual(order, ['1-start', '1-end', '2-start']);
  assert.deepEqual(results, [1, 2]);
});

test('CuaSessionRegistry: idle TTL evicts a session nobody has touched', async () => {
  let clock = 0;
  const disposed = [];
  const registry = new CuaSessionRegistry({
    createClient: async (key) => ({ key }),
    disposeClient: async (client) => { disposed.push(client.key); },
    idleTtlMs: 1000,
    now: () => clock,
  });
  await registry.call('a', async (c) => c.key);
  clock += 5000;
  await registry.call('b', async (c) => c.key); // any activity triggers an idle sweep
  assert.deepEqual(disposed, ['a']);
  assert.equal(registry.has('a'), false);
});

test('CuaSessionRegistry: release removes exactly the caller\'s own session', async () => {
  const disposed = [];
  const registry = new CuaSessionRegistry({ createClient: async (key) => ({ key }), disposeClient: async (c) => { disposed.push(c.key); } });
  await registry.call('a', async (c) => c.key);
  await registry.call('b', async (c) => c.key);
  const released = await registry.release('a');
  assert.equal(released, true);
  assert.deepEqual(disposed, ['a']);
  assert.equal(registry.has('a'), false);
  assert.equal(registry.has('b'), true);
  const releasedAgain = await registry.release('does-not-exist');
  assert.equal(releasedAgain, false);
});

test('window filters are typed and scoped to discovery', () => {
  const request = { action: 'list_windows', pid: 42, onScreenOnly: false };
  assert.deepEqual(validateCallRequest(request), { ...request, mode: null, timeoutMs: 10000 });
  for (const invalid of [{ pid: -1 }, { pid: '42' }, { onScreenOnly: 'false' }, { action: 'list_apps' }]) {
    assert.throws(() => validateCallRequest({ ...request, ...invalid }), CuaDriverProtocolError);
  }
});

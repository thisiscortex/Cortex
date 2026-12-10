'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const test = require('node:test');

const { createComputerControlBridge } = require('./computer-control-main');

function fakeChatHudArbitration() {
  const calls = [];
  let nextClickDecision = { action: 'pass' };
  return {
    calls,
    setNextClickDecision(decision) {
      nextClickDecision = decision;
    },
    async prepareCapture() {
      calls.push('prepareCapture');
      return { hidden: true };
    },
    async restoreCapture() {
      calls.push('restoreCapture');
      return { restored: true };
    },
    async beginClickArbitration(point) {
      calls.push(['beginClickArbitration', point]);
      return nextClickDecision;
    },
    async endClickArbitration() {
      calls.push('endClickArbitration');
    },
  };
}

async function makeBridge(overrides = {}) {
  const recordingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-computer-control-'));
  const bridge = createComputerControlBridge({ recordingsDir, preferredPort: 0, ...overrides });
  const url = await bridge.start();
  return { bridge, url, recordingsDir };
}

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  return { status: res.status, payload };
}

async function cleanup(ctx) {
  await ctx.bridge.stop();
  fs.rmSync(ctx.recordingsDir, { recursive: true, force: true });
}

test('an exact development port fails closed instead of scanning', async () => {
  const occupied = net.createServer();
  await new Promise((resolve, reject) => {
    occupied.once('error', reject);
    occupied.listen(0, '127.0.0.1', resolve);
  });
  const port = occupied.address().port;
  const recordingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-computer-control-'));
  const bridge = createComputerControlBridge({ recordingsDir, exactPort: port });
  try {
    await assert.rejects(bridge.start(), { code: 'EADDRINUSE' });
  } finally {
    await bridge.stop();
    await new Promise((resolve) => occupied.close(resolve));
    fs.rmSync(recordingsDir, { recursive: true, force: true });
  }
});

test('chat_hud_prepare_capture / chat_hud_restore_capture are bracket calls, not recorded as macro actions', async () => {
  const arbitration = fakeChatHudArbitration();
  const ctx = await makeBridge({ chatHudArbitration: arbitration });
  try {
    const prepared = await post(ctx.url, { name: 'chat_hud_prepare_capture' });
    assert.equal(prepared.status, 200);
    assert.deepEqual(prepared.payload, { hidden: true });

    const restored = await post(ctx.url, { name: 'chat_hud_restore_capture' });
    assert.equal(restored.status, 200);
    assert.deepEqual(restored.payload, { restored: true });

    assert.deepEqual(arbitration.calls, ['prepareCapture', 'restoreCapture']);
  } finally {
    await cleanup(ctx);
  }
});

test('capture bracket calls are a harmless default when no chat HUD arbitration is configured', async () => {
  const ctx = await makeBridge();
  try {
    const prepared = await post(ctx.url, { name: 'chat_hud_prepare_capture' });
    assert.deepEqual(prepared.payload, { hidden: false });
    const restored = await post(ctx.url, { name: 'chat_hud_restore_capture' });
    assert.deepEqual(restored.payload, { restored: false });
  } finally {
    await cleanup(ctx);
  }
});

test('a click covered by a desktop overlay fails explicitly when the overlay cannot move clear', async () => {
  const arbitration = fakeChatHudArbitration();
  arbitration.setNextClickDecision({ action: 'fail', reason: 'chat_hud_collision_unclearable' });
  const ctx = await makeBridge({ chatHudArbitration: arbitration });
  try {
    const { status, payload } = await post(ctx.url, { name: 'click', args: { x: 500, y: 500 } });
    assert.equal(status, 500);
    assert.match(payload.error, /Cortex desktop overlay covers \(500, 500\)/);
    // Only the arbitration check ran — the real mouse-click backend (nut.js)
    // must never be reached once arbitration says fail.
    assert.deepEqual(arbitration.calls, [['beginClickArbitration', { x: 500, y: 500 }]]);
  } finally {
    await cleanup(ctx);
  }
});

test('a drag arbitrates against its explicit start point, not an inferred one', async () => {
  const arbitration = fakeChatHudArbitration();
  arbitration.setNextClickDecision({ action: 'fail', reason: 'chat_hud_collision_unclearable' });
  const ctx = await makeBridge({ chatHudArbitration: arbitration });
  try {
    const { status } = await post(ctx.url, { name: 'drag', args: { fromX: 12, fromY: 34, x: 999, y: 999 } });
    assert.equal(status, 500);
    assert.deepEqual(arbitration.calls, [['beginClickArbitration', { x: 12, y: 34 }]]);
  } finally {
    await cleanup(ctx);
  }
});

test('keyboard-only and relative-cursor actions never trigger click arbitration', async () => {
  const arbitration = fakeChatHudArbitration();
  const ctx = await makeBridge({ chatHudArbitration: arbitration });
  try {
    // `wait` never reaches nut.js at all, so it's safe to execute for real
    // here and proves the arbitration hook isn't called for a non-coordinate action.
    const { status } = await post(ctx.url, { name: 'wait', args: { ms: 1 } });
    assert.equal(status, 200);
    assert.deepEqual(arbitration.calls, []);
  } finally {
    await cleanup(ctx);
  }
});

test('stop drains an in-flight response, closes idle sockets, is idempotent, and permits restart', async () => {
  const ctx = await makeBridge();
  let idle;
  try {
    idle = net.createConnection(new URL(ctx.url).port, '127.0.0.1');
    const idleClosed = new Promise((resolve) => idle.once('close', resolve));
    await new Promise((resolve, reject) => {
      idle.once('connect', resolve);
      idle.once('error', reject);
    });

    const responsePromise = post(ctx.url, { name: 'wait', args: { ms: 75 } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    const firstStop = ctx.bridge.stop();
    const repeatedStop = ctx.bridge.stop();
    assert.equal(firstStop, repeatedStop, 'repeated stop calls must share one shutdown');
    const response = await responsePromise;
    assert.equal(response.status, 200, 'an in-flight response must drain before shutdown completes');
    await firstStop;
    await idleClosed;
    assert.equal(ctx.bridge.url(), null);
    assert.equal(idle.destroyed, true, 'idle keep-alive sockets must close during shutdown');

    const restartedUrl = await ctx.bridge.start();
    const restarted = await post(restartedUrl, { name: 'wait', args: { ms: 1 } });
    assert.equal(restarted.status, 200);
  } finally {
    idle?.destroy();
    await cleanup(ctx);
  }
});

test('pointer context route requires the launch token and delegates the body', async () => {
  const seen = [];
  const pointerContext = {
    async handleBridgeRequest(body) {
      seen.push(body);
      return { status: 200, payload: { ok: true, echoed: body.sessionId } };
    },
  };
  const ctx = await makeBridge({ pointerContext, launchToken: 'test-token' });
  const endpoint = ctx.url.replace(/\/api\/computer-control$/, '/api/pointer-context');
  try {
    const call = (headers, body = { sessionId: 's1' }) => fetch(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    }).then(async (res) => ({ status: res.status, payload: await res.json().catch(() => ({})) }));
    assert.equal((await call({})).status, 401);
    assert.equal((await call({ authorization: 'Bearer wrong-token' })).status, 401);
    assert.equal(seen.length, 0, 'an unauthenticated request never reaches the host');
    const ok = await call({ authorization: 'Bearer test-token' });
    assert.deepEqual(ok, { status: 200, payload: { ok: true, echoed: 's1' } });
    assert.equal((await call({ authorization: 'Bearer test-token' }, { sessionId: 'x'.repeat(5000) })).status, 413);
    const get = await fetch(endpoint, { headers: { authorization: 'Bearer test-token' } });
    assert.equal(get.status, 405);
  } finally {
    await cleanup(ctx);
  }
});

test('pointer context route answers 503 when the host is absent', async () => {
  const ctx = await makeBridge({ launchToken: 'test-token' });
  try {
    const res = await fetch(ctx.url.replace(/\/api\/computer-control$/, '/api/pointer-context'), {
      method: 'POST', headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'pointer_context_unavailable');
  } finally {
    await cleanup(ctx);
  }
});

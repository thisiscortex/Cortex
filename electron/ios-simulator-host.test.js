'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createIosSimulatorHost } = require('./ios-simulator-host');

const launchToken = 'launch_token_abcdefghijklmnopqrstuvwxyz123456';
const owner = 'session:codex:session-1';
const capabilityBody = (turnId) => ({ owner, turnId, workspaceRoot: '/tmp/cortex-project', mutations: true });

async function post(origin, pathname, token, body, headers = {}) {
  const response = await fetch(`${origin}${pathname}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test('host mints one attachment-bound capability, executes, revokes and rejects replay', async () => {
  let generation = 'generation-a';
  const actions = [];
  const host = createIosSimulatorHost({
    launchToken,
    attachmentAuthority: (candidate) => candidate === owner ? { owner, generation } : null,
    performAction: async (capability, action, args) => {
      actions.push({ capability, action, args });
      return { action };
    },
  });
  const origin = await host.start();
  try {
    const unavailable = await post(origin, '/v1/capability', launchToken, {
      owner: 'session:claude:missing', turnId: 'turn-1', workspaceRoot: '/tmp/cortex-project', mutations: true,
    });
    assert.deepEqual(unavailable, { status: 200, body: { available: false } });

    const minted = await post(origin, '/v1/capability', launchToken, capabilityBody('turn-1'));
    assert.equal(minted.status, 200);
    assert.equal(minted.body.available, true);
    assert.match(minted.body.token, /^[A-Za-z0-9_-]{32,512}$/);
    assert.equal(host.capabilityCount(), 1);

    const action = await post(origin, '/v1/action', minted.body.token, { action: 'status', args: {} });
    assert.deepEqual(action, { status: 200, body: { ok: true, result: { action: 'status' } } });
    assert.equal(actions[0].capability.owner, owner);
    assert.equal(actions[0].capability.turnId, 'turn-1');
    assert.equal(actions[0].capability.workspaceRoot, '/tmp/cortex-project');
    assert.equal(actions[0].capability.mutations, true);
    assert.equal(actions[0].capability.signal.aborted, false);

    generation = 'generation-b';
    const stale = await post(origin, '/v1/action', minted.body.token, { action: 'status', args: {} });
    assert.equal(stale.status, 403);
    assert.equal(stale.body.code, 'ios_simulator_capability_invalid');
    assert.equal(actions[0].capability.signal.aborted, true, 'stale attachment generation aborts in-flight turn work');

    const second = await post(origin, '/v1/capability', launchToken, capabilityBody('turn-2'));
    await post(origin, '/v1/action', second.body.token, { action: 'status', args: {} });
    const secondSignal = actions.at(-1).capability.signal;
    const revoked = await post(origin, '/v1/revoke', launchToken, { token: second.body.token });
    assert.deepEqual(revoked, { status: 200, body: { ok: true } });
    assert.equal(secondSignal.aborted, true, 'turn revoke aborts in-flight native work');
    assert.equal((await post(origin, '/v1/action', second.body.token, { action: 'status', args: {} })).status, 403);
  } finally {
    await host.stop();
  }
});

test('host authenticates before accepting action and rejects browser origins', async () => {
  const host = createIosSimulatorHost({
    launchToken,
    attachmentAuthority: () => ({ owner, generation: 'g' }),
    performAction: async () => ({ ok: true }),
  });
  const origin = await host.start();
  try {
    assert.equal((await post(origin, '/v1/capability', 'wrong_token_abcdefghijklmnopqrstuvwxyz123456', capabilityBody('turn-1'))).status, 403);
    assert.equal((await post(origin, '/v1/capability', launchToken, capabilityBody('turn-1'), { Origin: 'http://127.0.0.1:3000' })).status, 403);
    assert.equal((await post(origin, '/v1/capability', launchToken, { ...capabilityBody('turn-1'), extra: true })).status, 400);
    assert.equal((await post(origin, '/v1/capability?extra=1', launchToken, capabilityBody('turn-1'))).status, 404);
  } finally {
    await host.stop();
  }
});

test('build mutation requires one host-enforced approval bound to the same turn', async () => {
  const actions = [];
  const host = createIosSimulatorHost({
    launchToken,
    attachmentAuthority: () => ({ owner, generation: 'g' }),
    performAction: async (_capability, action) => { actions.push(action); return { action }; },
  });
  const origin = await host.start();
  try {
    const minted = await post(origin, '/v1/capability', launchToken, capabilityBody('turn-build'));
    assert.equal((await post(origin, '/v1/action', minted.body.token, { action: 'build_start', args: {} })).status, 403);
    assert.equal((await post(origin, '/v1/approve-build', launchToken, { token: minted.body.token, turnId: 'wrong-turn', workspaceRoot: '/tmp/cortex-project' })).status, 403);
    assert.equal((await post(origin, '/v1/approve-build', launchToken, { token: minted.body.token, turnId: 'turn-build', workspaceRoot: '/tmp/wrong-project' })).status, 403);
    assert.equal((await post(origin, '/v1/approve-build', launchToken, { token: minted.body.token, turnId: 'turn-build', workspaceRoot: '/tmp/cortex-project' })).status, 200);
    assert.equal((await post(origin, '/v1/action', minted.body.token, { action: 'build_start', args: {} })).status, 200);
    assert.equal((await post(origin, '/v1/action', minted.body.token, { action: 'build_start', args: {} })).status, 403);
    assert.deepEqual(actions, ['build_start']);
  } finally {
    await host.stop();
  }
});

test('host rejects wrong content type, oversized bodies, and expired capabilities', async () => {
  let clock = 1_000;
  const host = createIosSimulatorHost({
    launchToken,
    now: () => clock,
    attachmentAuthority: () => ({ owner, generation: 'g' }),
    performAction: async () => ({ ok: true }),
  });
  const origin = await host.start();
  try {
    assert.equal((await post(origin, '/v1/capability', launchToken, capabilityBody('turn-1'), { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post(origin, '/v1/capability', launchToken, {
      ...capabilityBody('turn-1'), workspaceRoot: `/${'x'.repeat(33 * 1024)}`,
    })).status, 413);
    const minted = await post(origin, '/v1/capability', launchToken, capabilityBody('turn-1'));
    clock += 2 * 60 * 60_000 + 1;
    const expired = await post(origin, '/v1/action', minted.body.token, { action: 'status', args: {} });
    assert.equal(expired.status, 403);
    assert.equal(host.capabilityCount(), 0);
  } finally {
    await host.stop();
  }
});

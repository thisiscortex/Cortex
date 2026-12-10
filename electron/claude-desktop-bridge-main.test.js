'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { startClaudeDesktopHost } = require('./claude-desktop-bridge-main');
const sessionId = 'local_de9d10cb-8a9d-4b99-a5ab-fef24d5a2f3e';
const signature = 'a'.repeat(64);
test('native host rejects browser, unauthenticated, stale and unavailable actions', async () => {
  let actions = 0;
  const nativeAdapter = { run: async raw => {
    const input = JSON.parse(raw);
    if (input.action) { actions++; return JSON.stringify({ status: 'action_requested' }); }
    return JSON.stringify({ status: 'available', sessionId, signature, appVersion: '2.26454.0', ownerKey: 'owner',
      phase: 'running', canStop: true, permission: null });
  } };
  const host = await startClaudeDesktopHost({ app: new EventEmitter(), env: {}, platform: 'darwin', nativeAdapter });
  const post = (operation, body, headers = {}) => fetch(`${host.url}/${operation}`, { method: 'POST',
    headers: { Authorization: `Bearer ${host.token}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await post('snapshot', { sessionId }, { Authorization: 'Bearer wrong' })).status, 403);
    assert.equal((await post('snapshot', { sessionId }, { Origin: 'https://example.org' })).status, 403);
    assert.equal((await post('snapshot', { sessionId, pid: 1 })).status, 400);
    assert.equal((await post('action', { sessionId, action: 'stop', expectedSignature: 'b'.repeat(64) })).status, 409);
    assert.equal((await post('action', { sessionId, action: 'allow', expectedSignature: signature })).status, 400, 'the native host never answers permissions');
    assert.equal(actions, 0);
    assert.equal((await post('action', { sessionId, action: 'stop', expectedSignature: signature })).status, 200);
    assert.equal(actions, 1);
  } finally { host.close(); }
});

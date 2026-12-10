'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createSessionOpenHost, normalizeTarget } = require('./session-open-main');

const TARGET = { provider: 'codex', slug: 'project', sessionId: 'session-1' };

test('session open host authenticates and delegates only exact local targets', async () => {
  const calls = [];
  const host = createSessionOpenHost({
    openWorkspace: async (target) => calls.push(['workspace', target]),
    openPopup: async (target) => calls.push(['popup', target]),
    openDraft: async (target) => calls.push(['draft', target]),
    env: { ELECTRON_SESSION_OPEN_TOKEN: 'a'.repeat(64) },
  });
  const bridge = await host.start();
  try {
    const denied = await fetch(`${bridge.url}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...TARGET, surface: 'workspace' }) });
    assert.equal(denied.status, 403);
    const opened = await fetch(`${bridge.url}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ ...TARGET, surface: 'popup' }) });
    assert.equal(opened.status, 202); assert.equal((await opened.json()).accepted, true);
    assert.deepEqual(calls, [['popup', TARGET]]);
    const draft = await fetch(`${bridge.url}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ provider: 'claude', draft: true, surface: 'workspace' }) });
    assert.equal(draft.status, 202);
    assert.deepEqual(calls.at(-1), ['draft', { provider: 'claude', draft: true }]);
    const invalid = await fetch(`${bridge.url}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }, body: JSON.stringify({ ...TARGET, surface: 'workspace', url: 'https://evil.invalid' }) });
    assert.equal(invalid.status, 400);
  } finally { host.dispose(); }
});

test('session open target validation is bounded and provider-total', () => {
  assert.deepEqual(normalizeTarget({ ...TARGET, surface: 'workspace' }), { ...TARGET, surface: 'workspace' });
  assert.equal(normalizeTarget({ ...TARGET, provider: 'unknown', surface: 'workspace' }), null);
  assert.equal(normalizeTarget({ ...TARGET, slug: '', surface: 'workspace' }), null);
  assert.equal(normalizeTarget({ ...TARGET, surface: 'window' }), null);
  assert.deepEqual(normalizeTarget({ provider: 'kimi', draft: true, surface: 'workspace' }), { provider: 'kimi', draft: true, surface: 'workspace' });
  assert.equal(normalizeTarget({ provider: 'kimi', draft: true, surface: 'popup' }), null);
  assert.equal(normalizeTarget({ provider: 'kimi', draft: true, surface: 'workspace', cwd: 'relative' }), null);
});

test('session open host reports an owner failure without exposing the target in metadata', async () => {
  const reports = [];
  const host = createSessionOpenHost({ openWorkspace: async () => { throw new Error('private target failure'); },
    openPopup: async () => {}, openDraft: async () => {}, report: (error, metadata) => reports.push({ error, metadata }),
    env: { ELECTRON_SESSION_OPEN_TOKEN: 'b'.repeat(64) } });
  const bridge = await host.start();
  try {
    const response = await fetch(`${bridge.url}/open`, { method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` },
    body: JSON.stringify({ ...TARGET, surface: 'workspace' }) });
    assert.equal(response.status, 503); assert.equal(reports.length, 1);
    assert.deepEqual(reports[0].metadata, { runtime: 'main', operation: 'ipc', surface: 'workspace' });
    assert.equal(JSON.stringify(reports[0].metadata).includes(TARGET.sessionId), false);
  } finally { host.dispose(); }
});

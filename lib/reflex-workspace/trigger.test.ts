import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isReflexToken, publishReflexEndpoint, triggerReflexWorkspace } from './trigger';
import type { ReflexWorkspaceRecord } from './store';

const workspace: ReflexWorkspaceRecord = {
  id: 'w1', name: 'Deploy', provider: 'claude', cwd: '/tmp/w', slug: '-tmp-w', createdAt: '2026-01-01T00:00:00Z',
  sessions: {
    settings: { sessionId: 's-settings', slug: '-tmp-w' },
    stimulus: { sessionId: 's-stimulus', slug: '-tmp-w' },
    action: { sessionId: 's-action', slug: '-tmp-w' },
  },
};

test('the endpoint token is private, stable across ports and required', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-trigger-')), 'reflex-trigger.json');
  assert.equal(isReflexToken('anything', file), false);
  publishReflexEndpoint('http://127.0.0.1:3000', file);
  const { token } = JSON.parse(fs.readFileSync(file, 'utf8'));
  publishReflexEndpoint('http://127.0.0.1:3001', file);
  const next = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(next.token, token);
  assert.equal(next.url, 'http://127.0.0.1:3001/api/reflex-workspace/trigger');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(isReflexToken(token, file), true);
  assert.equal(isReflexToken(`${token}0`, file), false);
  assert.equal(isReflexToken(null, file), false);
});

test('wakes Stimulus as configured, or gives Action the instruction', async () => {
  const calls: { url: string; message: string }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, message: JSON.parse(String(init.body)).message });
    return new Response('{"type":"done"}\n');
  }) as unknown as typeof fetch;
  const origin = 'http://127.0.0.1:3000';

  assert.deepEqual(await triggerReflexWorkspace({ origin, workspace, fetchImpl }), { target: 'stimulus' });
  assert.deepEqual(await triggerReflexWorkspace({ origin, workspace, instruction: ' staging only ', fetchImpl }), { target: 'action' });
  assert.match(calls[0].url, /s-stimulus\?provider=claude$/);
  assert.match(calls[0].message, /STIMULUS\.md/);
  assert.match(calls[1].url, /s-action\?provider=claude$/);
  assert.equal(calls[1].message, 'staging only');
});

test('reports a refused turn', async () => {
  const fetchImpl = (async () => Response.json({ error: 'busy' }, { status: 409 })) as unknown as typeof fetch;
  await assert.rejects(triggerReflexWorkspace({ origin: 'http://x', workspace, fetchImpl }), /busy/);
});

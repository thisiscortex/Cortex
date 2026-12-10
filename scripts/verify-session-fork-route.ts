import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fork-route-'));
const priorStateRoot = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = root;

try {
  const { createSessionForkBoundary } = await import('../lib/session-fork/boundary');
  const { writeSessionForkSnapshot } = await import('../lib/session-fork/snapshot');
  const route = await import('../app/api/session-forks/[forkId]/history/route');
  const capabilityRoute = await import('../app/api/session-forks/[forkId]/first-send-capability/route');
  const statusRoute = await import('../app/api/session-forks/[forkId]/route');
  const messages = [{ role: 'user' as const, text: 'history one' }, { role: 'assistant' as const, text: 'history two' }];
  const boundary = createSessionForkBoundary({
    source: { provider: 'codex', providerHomeKey: 'home-key', sessionId: 'source-id', slug: 'project' },
    sourceRevision: 'revision', messages, completedMessageCount: messages.length, activeTurn: false,
  });
  writeSessionForkSnapshot({ forkId: 'fork_route_0001', boundary, messages, cwd: '/tmp/cortex-fork-route' });
  const page = await route.GET(new Request('http://127.0.0.1/api/session-forks/fork_route_0001/history?limit=1'), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await page.json(), { forkId: 'fork_route_0001', direction: 'forward', start: 0, end: 1, messages: [messages[0]], nextCursor: 1 });
  const backward = await route.GET(new Request('http://127.0.0.1/api/session-forks/fork_route_0001/history?direction=backward&cursor=2&limit=1'), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  assert.equal(backward.status, 200);
  assert.deepEqual(await backward.json(), { forkId: 'fork_route_0001', direction: 'backward', start: 1, end: 2, messages: [messages[1]], nextCursor: 1 });
  const invalid = await route.GET(new Request('http://127.0.0.1/api/session-forks/fork_route_0001/history?cursor=nope'), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, 'fork_history_invalid');
  const invalidDirection = await route.GET(new Request('http://127.0.0.1/api/session-forks/fork_route_0001/history?direction=sideways'), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  assert.equal(invalidDirection.status, 400);
  const missing = await route.GET(new Request('http://127.0.0.1/api/session-forks/fork_missing_0001/history'), { params: Promise.resolve({ forkId: 'fork_missing_0001' }) });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'fork_not_found');
  const capability = await capabilityRoute.POST(new Request('http://127.0.0.1/api/session-forks/fork_route_0001/first-send-capability', { method: 'POST', body: JSON.stringify({ provider: 'claude' }) }), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  assert.equal(capability.status, 200);
  const capabilityBody = await capability.json();
  assert.equal(typeof capabilityBody.capability, 'string');
  const status = await statusRoute.GET(new Request('http://127.0.0.1/api/session-forks/fork_route_0001'), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), {
    forkId: 'fork_route_0001',
    state: 'ready_draft',
    source: boundary.source,
    boundary,
    cwd: '/tmp/cortex-fork-route',
    folderFork: false,
    messageCount: messages.length,
    omissions: {
      version: 1,
      policy: 'visible_text_only',
      imageAssets: 0,
      toolUses: 0,
      reasoningMessages: 0,
      usageMessages: 0,
      schedules: 0,
      changeSummaries: 0,
      presentationMetadataMessages: 0,
    },
    target: null,
  });
  const { claimSessionForkFirstSend } = await import('../lib/session-fork/dispatch');
  const { adoptDurableSessionForkTarget } = await import('../lib/session-fork/target-store');
  const claim = claimSessionForkFirstSend({ capability: capabilityBody.capability, currentRequestDigest: 'a'.repeat(64) });
  assert.equal(claim.kind, 'claimed');
  const uncertainStatus = await statusRoute.GET(new Request('http://127.0.0.1/api/session-forks/fork_route_0001'), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  const uncertainBody = await uncertainStatus.json();
  assert.equal(uncertainBody.state, 'reconciliation_required');
  assert.deepEqual(uncertainBody.dispatch, { provider: 'claude', createdAt: claim.lease.createdAt });
  assert.equal(uncertainBody.target, null);
  const blockedCapability = await capabilityRoute.POST(new Request('http://127.0.0.1/api/session-forks/fork_route_0001/first-send-capability', { method: 'POST', body: JSON.stringify({ provider: 'claude' }) }), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  assert.equal(blockedCapability.status, 409);
  assert.equal((await blockedCapability.json()).code, 'fork_reconciliation_required');
  adoptDurableSessionForkTarget({
    forkId: 'fork_route_0001',
    lease: claim.lease,
    target: { provider: 'claude', sessionId: 'child-route-id', slug: 'child-project', cwd: '/tmp/cortex-fork-route' },
  });
  const adoptedStatus = await statusRoute.GET(new Request('http://127.0.0.1/api/session-forks/fork_route_0001'), { params: Promise.resolve({ forkId: 'fork_route_0001' }) });
  const adoptedBody = await adoptedStatus.json();
  assert.equal(adoptedBody.state, 'adopted');
  assert.equal(adoptedBody.target.sessionId, 'child-route-id');
  assert.equal('dispatch' in adoptedBody, false);
  console.log('Session fork history route verification passed.');
} finally {
  if (priorStateRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = priorStateRoot;
  fs.rmSync(root, { recursive: true, force: true });
}

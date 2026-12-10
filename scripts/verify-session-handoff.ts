import assert from 'node:assert/strict';
import { POST } from '../app/api/session/handoff/route';
import { registerApprovalTurn, resolveApprovalUiDecision, unregisterApprovalTurn } from '../lib/approval-registry';
import { mintInternalBrowserCapability } from '../lib/internal-browser-capability';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';
import { prepareSessionHandoff } from '../components/session-handoff/prepareSessionHandoff';

const origin = 'http://localhost:3100';
const turnId = 'handoff-verifier-turn';
const sessionId = 'handoff-verifier-session';
const capability = mintInternalBrowserCapability(sessionId, origin);
const events: Record<string, any>[] = [];

registerApprovalTurn({ turnId, sessionId, handoffWindow: true, send: (event) => events.push(event as Record<string, any>) });
registerActiveTurn({ turnId, provider: 'claude', sessionId });

function post(token: string, body: Record<string, unknown>) {
  return POST(new Request(`${origin}/api/session/handoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': token, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify(body),
  }));
}

async function decisionFor(response: Promise<Response>, decision: 'allow' | 'deny') {
  for (let i = 0; i < 200; i += 1) {
    const approval = events.findLast((event) => event.type === 'approval' && !event.handled);
    if (approval) {
      approval.handled = true;
      assert.equal(resolveApprovalUiDecision(approval.id, decision), true);
      return response;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Handoff approval did not reach the turn stream.');
}

try {
  assert.equal((await post('wrong-capability', { targetProvider: 'claude' })).status, 403);
  assert.equal((await post(capability, { targetProvider: 'unknown' })).status, 400);
  const previousMetaFlag = process.env.CORTEX_META_MODEL_API;
  process.env.CORTEX_META_MODEL_API = '0';
  try {
    const unavailable = await post(capability, { targetProvider: 'meta' });
    assert.equal(unavailable.status, 409);
    assert.match((await unavailable.json()).error, /not configured/);
  } finally {
    if (previousMetaFlag === undefined) delete process.env.CORTEX_META_MODEL_API;
    else process.env.CORTEX_META_MODEL_API = previousMetaFlag;
  }

  const denied = await decisionFor(post(capability, { targetProvider: 'claude' }), 'deny');
  assert.equal((await denied).status, 403);
  assert.equal(events.filter((event) => event.type === 'handoff').length, 0);

  const first = await decisionFor(post(capability, { targetProvider: 'claude', prompt: 'Carry the context.' }), 'allow');
  assert.equal((await first).status, 200);
  const second = await decisionFor(post(capability, { targetProvider: 'codex', mode: 'continue', autoStart: false }), 'allow');
  assert.equal((await second).status, 200);
  const handoffs = events.filter((event) => event.type === 'handoff');
  assert.equal(handoffs.length, 2);
  assert.equal(handoffs[0].id, handoffs[1].id, 'later requests replace the same turn-scoped handoff');
  assert.equal(handoffs[1].targetProvider, 'codex');
  assert.equal(handoffs[1].autoStart, false);

  unregisterApprovalTurn(turnId);
  registerApprovalTurn({ turnId, sessionId, handoffWindow: () => false, send: (event) => events.push(event as Record<string, any>) });
  assert.equal((await post(capability, { targetProvider: 'claude' })).status, 403);
} finally {
  unregisterApprovalTurn(turnId);
  unregisterActiveTurn(turnId);
}

const originalFetch = globalThis.fetch;
let forkAttempts = 0;
globalThis.fetch = (async (request: string | URL | Request) => {
  const url = String(request);
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  if (url === '/api/session-forks') {
    forkAttempts++;
    return forkAttempts === 1 ? json({ error: 'Wait for the parent turn.', code: 'fork_source_active' }, 422)
      : json({ forkId: 'fork-fixture', cwd: '/tmp/fixture', messageCount: 0 }, 201);
  }
  if (url.endsWith('/first-send-capability')) return json({ capability: 'first-send-fixture' });
  if (url.includes('/history?')) return json({ messages: [] });
  if (url.includes('/export?')) return new Response('{"role":"user","text":"Hello"}\n', {
    headers: { 'content-disposition': 'attachment; filename="history.jsonl"' },
  });
  if (url.startsWith('/api/projects/')) return json({ cwd: '/tmp/fixture' });
  throw new Error(`Unexpected handoff fixture request: ${url}`);
}) as typeof fetch;
try {
  const source = { provider: 'claude' as const, slug: '-fixture', sessionId: 'source-fixture', title: 'Parent' };
  const fork = await prepareSessionHandoff(source, { type: 'handoff', id: turnId,
    targetProvider: 'codex', mode: 'fork', prompt: 'Carry context.', autoStart: true });
  assert.equal(forkAttempts, 2, 'active parent retries after the turn flushes');
  assert.equal(fork.mode, 'fork');
  if (fork.mode === 'fork') {
    assert.equal(fork.draft.capability, 'first-send-fixture');
    assert.equal(fork.draft.handoffAutoStart, true);
  }
  const continuation = await prepareSessionHandoff(source, { type: 'handoff', id: turnId,
    targetProvider: 'codex', mode: 'continue', prompt: '', autoStart: false });
  assert.equal(continuation.mode, 'continue');
  if (continuation.mode === 'continue') {
    assert.equal(continuation.draft.transcript.name, 'history.jsonl');
    assert.equal(continuation.draft.handoffAutoStart, false);
  }
} finally {
  globalThis.fetch = originalFetch;
}

console.log('session handoff route and preparation verification passed');

import assert from 'node:assert/strict';
import {
  applySessionForkAdoptedStreamEvent,
  createSessionStreamed,
  isSessionForkAdoptedStreamEvent,
} from '../components/session-workspace/createSessionStream';
import { isSessionHandoffEvent } from '../components/session-workspace/sessionHandoff';

const event = {
  type: 'session_adopted',
  forkId: 'fork-12345678',
  forkRequestId: 'request-12345678',
  dispatchId: '00000000-0000-4000-8000-000000000001',
  provider: 'codex',
  sessionId: '00000000-0000-4000-8000-000000000002',
  slug: '-fixture',
  cwd: '/tmp/fixture',
};
assert.equal(isSessionForkAdoptedStreamEvent(event), true);
assert.equal(isSessionForkAdoptedStreamEvent({ ...event, dispatchId: '' }), false);
assert.equal(isSessionForkAdoptedStreamEvent({ ...event, type: 'done' }), false);
assert.equal(isSessionForkAdoptedStreamEvent({ type: 'session_adopted' }), false);
assert.equal(isSessionForkAdoptedStreamEvent({ ...event, provider: 'not-a-provider' }), false);
const adopted = applySessionForkAdoptedStreamEvent(null, event);
assert.deepEqual(adopted, { provider: 'codex', sessionId: event.sessionId, slug: event.slug, cwd: event.cwd });
assert.equal(applySessionForkAdoptedStreamEvent(adopted, event), adopted, 'duplicate adoption must retain one canonical identity');
assert.throws(() => applySessionForkAdoptedStreamEvent(adopted, { ...event, sessionId: 'different-session' }), /already adopted/);

const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response([
  JSON.stringify({ type: 'turn', turnId: 'turn-1' }),
  JSON.stringify(event),
  JSON.stringify({ type: 'done', reply: 'complete', sessionId: event.sessionId, slug: event.slug }),
].join('\n') + '\n', { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
try {
  const streamed = await createSessionStreamed({ message: 'current command', provider: 'codex' }, undefined, undefined);
  assert.deepEqual(streamed, {
    reply: 'complete',
    sessionId: event.sessionId,
    slug: event.slug,
    adoption: adopted,
  });
} finally {
  globalThis.fetch = originalFetch;
}

// A first turn that fails or is stopped after the provider persisted a session
// must surface that identity so the renderer adopts it instead of stranding it.
const ndjson = (events: unknown[]) => async () => new Response(
  events.map((value) => JSON.stringify(value)).join('\n') + '\n',
  { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } },
);
try {
  globalThis.fetch = ndjson([
    { type: 'turn', turnId: 'turn-2' },
    { type: 'error', error: 'provider crashed', code: 'provider_failed', slug: '-fixture', sessionId: 'persisted-1' },
  ]) as typeof fetch;
  await assert.rejects(
    createSessionStreamed({ message: 'fail after persisting', provider: 'claude' }, undefined, undefined),
    (error: any) => error.message === 'provider crashed'
      && error.code === 'provider_failed'
      && error.strandedSession?.slug === '-fixture'
      && error.strandedSession?.sessionId === 'persisted-1',
  );
  globalThis.fetch = ndjson([{ type: 'turn', turnId: 'turn-3' }, { type: 'stopped', slug: '-fixture', sessionId: 'persisted-2' }]) as typeof fetch;
  await assert.rejects(
    createSessionStreamed({ message: 'stop after persisting', provider: 'claude' }, undefined, undefined),
    (error: any) => error.stopped === true && error.strandedSession?.sessionId === 'persisted-2',
  );
  globalThis.fetch = ndjson([{ type: 'error', error: 'failed before persisting' }]) as typeof fetch;
  await assert.rejects(
    createSessionStreamed({ message: 'fail early', provider: 'claude' }, undefined, undefined),
    (error: any) => error.message === 'failed before persisting' && error.strandedSession === undefined,
  );
} finally {
  globalThis.fetch = originalFetch;
}
console.log('Session fork adoption stream verification passed.');

const handoff = { type: 'handoff', id: 'turn-handoff', targetProvider: 'claude', mode: 'fork', prompt: 'Carry this state.', autoStart: true };
assert.equal(isSessionHandoffEvent(handoff), true);
assert.equal(isSessionHandoffEvent({ ...handoff, targetProvider: 'foreign' }), false);
assert.equal(isSessionHandoffEvent({ ...handoff, prompt: 'x'.repeat(4001) }), false);
const observed: unknown[] = [];
try {
  globalThis.fetch = ndjson([handoff, { type: 'done', reply: 'complete', sessionId: 'session-1', slug: '-fixture' }]) as typeof fetch;
  await createSessionStreamed({ message: 'handoff', provider: 'codex' }, undefined, undefined, (message) => observed.push(message));
  assert.deepEqual(observed, [handoff, { type: 'done', reply: 'complete', model: undefined, sessionId: 'session-1', slug: '-fixture' }]);
  observed.length = 0;
  globalThis.fetch = ndjson([handoff, { type: 'stopped' }]) as typeof fetch;
  await assert.rejects(createSessionStreamed({ message: 'stop handoff', provider: 'codex' }, undefined, undefined, (message) => observed.push(message)));
  assert.deepEqual(observed, [handoff, { type: 'stopped' }]);
} finally {
  globalThis.fetch = originalFetch;
}

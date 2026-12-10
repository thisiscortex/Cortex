import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRealtimeEvents, requestRealtimeRecovery, type RealtimeEvent, type RealtimeSession } from './codex-realtime-session';

const event = (seq: number, method = 'fixture'): RealtimeEvent => ({ seq, method, params: {}, sizeChars: 1 });
const deadline = async <T>(promise: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Buffered event slept without another producer wake')), 500);
  })]); } finally { clearTimeout(timer!); }
};
function fixture(events: RealtimeEvent[]) {
  const id = 'voice-event-test-' + crypto.randomUUID();
  const session = { id, sessionId: id, events, waiters: [], activeEventReaders: 0, closed: false, lastSeen: 0 } as unknown as RealtimeSession;
  const sessions = (globalThis as any).__cortexCodexRealtimeSessionRuntime.sessions as Map<string, RealtimeSession>;
  sessions.set(id, session);
  const abort = new AbortController();
  const iterator = readRealtimeEvents(id, 0, abort.signal);
  return { session, iterator, abort, async cleanup() {
    abort.abort();
    await iterator.return(undefined);
    sessions.delete(id);
    assert.equal(session.activeEventReaders, 0);
    assert.equal(session.waiters.length, 0);
  } };
}

test('producer publishing while consumer handles yield cannot strand a buffered result', async () => {
  const f = fixture([event(1)]);
  try {
    assert.equal((await f.iterator.next()).value?.seq, 1);
    assert.equal(f.session.waiters.length, 0, 'generator is suspended at yield');
    f.session.events.push(event(2, 'cortex/realtime/speech-result-available'));
    for (const wake of f.session.waiters.splice(0)) wake();
    assert.equal((await deadline(f.iterator.next())).value?.seq, 2);
  } finally { await f.cleanup(); }
});

test('recovery and final close published during yield are drained in order', async () => {
  const f = fixture([event(1)]);
  try {
    await f.iterator.next();
    f.session.events.push(event(2, 'cortex/realtime/recovery-requested'), event(3, 'thread/realtime/closed'));
    f.session.closed = true;
    assert.equal((await deadline(f.iterator.next())).value?.seq, 2);
    assert.equal((await deadline(f.iterator.next())).value?.seq, 3);
    assert.equal((await deadline(f.iterator.next())).done, true);
  } finally { await f.cleanup(); }
});

test('aborting an idle event reader removes its waiter and reader lease', async () => {
  const f = fixture([]);
  try {
    const pending = f.iterator.next();
    await Promise.resolve();
    f.abort.abort();
    assert.equal((await deadline(pending)).done, true);
  } finally { await f.cleanup(); }
});


test('recovery refuses active and queued work without mutating the live session', async () => {
  const f = fixture([]);
  Object.assign(f.session, { provider: 'codex', stopping: false,
    lastTranscriptAt: { user: Date.now() - 60_000, assistant: 0 } });
  try {
    for (const patch of [
      { executorRunning: true, pendingRelayRequest: null, relayPumpActive: false },
      { executorRunning: false, pendingRelayRequest: { request: 'retained queued work' }, relayPumpActive: false },
      { executorRunning: false, pendingRelayRequest: null, relayPumpActive: true },
    ]) {
      Object.assign(f.session, patch);
      assert.equal(requestRealtimeRecovery(f.session.id, 'input_endpoint_stalled'), 'busy');
      assert.equal(f.session.closed, false);
      assert.equal(f.session.stopping, false);
      assert.equal(f.session.pendingRelayRequest, patch.pendingRelayRequest as any);
      assert.equal(f.session.events.length, 0, 'busy refusal emits no teardown/recovery event');
    }
    Object.assign(f.session, { executorRunning: false, pendingRelayRequest: null, relayPumpActive: false,
      lastTranscriptAt: { user: Date.now(), assistant: 0 } });
    assert.equal(requestRealtimeRecovery(f.session.id, 'speech_response_stalled'), 'busy');
    assert.equal(f.session.events.length, 0);
    assert.equal(requestRealtimeRecovery('unknown-' + f.session.id, 'input_transport_stalled'), 'unavailable');
  } finally { await f.cleanup(); }
});

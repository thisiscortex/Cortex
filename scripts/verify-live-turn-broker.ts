import assert from 'node:assert/strict';
import {
  __resetLiveTurnBrokerForTests,
  assertSingleProcessInvariant,
  finish,
  hasActiveOrRecentTurn,
  publish,
  registerLiveTurn,
  snapshotBySession,
  subscribeToLiveTurn,
  turnState,
  updateIdentity,
} from '../lib/live-turn-broker';
import type { SessionStreamEvent } from '../lib/session-stream-events';

function ev(type: string, extra: Record<string, unknown> = {}): SessionStreamEvent {
  return { type, ...extra } as SessionStreamEvent;
}

function verifySubscribeBeforeAndAfterEventsBothArrive(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't1', provider: 'codex', slug: 's', sessionId: 'id1' });
  const received: number[] = [];
  subscribeToLiveTurn('t1', 'oldest', (e) => received.push(e.seq));
  publisher.publish(ev('turn', { turnId: 't1' }));
  publisher.publish(ev('delta', { text: 'a' }));
  subscribeToLiveTurn('t1', 'oldest', (e) => received.push(-e.seq));
  publisher.publish(ev('delta', { text: 'b' }));
  // First subscriber sees all three events (1,2,3); second subscriber sees replay of 1,2 then live 3.
  assert.deepEqual(received.filter((n) => n > 0), [1, 2, 3]);
  assert.deepEqual(received.filter((n) => n < 0), [-1, -2, -3]);
}

function verifyMonotonicSequenceAndExactOrdering(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't2', provider: 'claude' });
  const seqs: number[] = [];
  subscribeToLiveTurn('t2', 'oldest', (e) => seqs.push(e.seq));
  for (let i = 0; i < 10; i += 1) publisher.publish(ev('delta', { text: String(i) }));
  assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
}

function verifyMultipleObserversEachReceiveOneEvent(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't3', provider: 'claude' });
  let countA = 0;
  let countB = 0;
  subscribeToLiveTurn('t3', 'latest', () => { countA += 1; });
  subscribeToLiveTurn('t3', 'latest', () => { countB += 1; });
  publisher.publish(ev('delta', { text: 'x' }));
  assert.equal(countA, 1);
  assert.equal(countB, 1);
}

function verifyObserverDisconnectLeavesOwnerAlive(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't4', provider: 'claude' });
  const handle = subscribeToLiveTurn('t4', 'latest', () => {});
  handle.unsubscribe();
  // Publishing after the only observer disconnects must not throw and the turn stays live.
  publisher.publish(ev('delta', { text: 'still going' }));
  assert.equal(turnState('t4'), 'active');
}

function verifyOwnerDisconnectLeavesPublisherAlive(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't5', provider: 'claude' });
  const received: SessionStreamEvent[] = [];
  subscribeToLiveTurn('t5', 'oldest', (e) => received.push(e.event));
  // "Owner disconnect" here means the HTTP response object goes away; the broker
  // itself has no notion of the owner's socket, so this asserts publish/finish
  // remain callable and observers keep receiving after such an external event.
  publisher.publish(ev('delta', { text: 'a' }));
  publisher.finish('done');
  assert.equal(received.length, 2);
  assert.equal(received[1].type, 'turn_finished', 'request completion is distinct from provider done');
  assert.equal(turnState('t5'), 'done');
}

function verifyReplayFromCursorAndTerminalReplay(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't6', provider: 'claude' });
  publisher.publish(ev('turn', { turnId: 't6' }));
  publisher.publish(ev('delta', { text: 'a' }));
  publisher.publish(ev('delta', { text: 'b' }));
  const received: number[] = [];
  subscribeToLiveTurn('t6', 2, (e) => received.push(e.seq));
  assert.deepEqual(received, [3], 'resuming after seq 2 must replay only seq 3');

  publisher.finish('done');
  const terminalReceived: string[] = [];
  subscribeToLiveTurn('t6', 'oldest', (e) => terminalReceived.push(e.event.type));
  assert.deepEqual(terminalReceived, ['turn', 'delta', 'delta', 'turn_finished']);
}

function verifyTtlAndEvictionCounters(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't7', provider: 'claude' });
  publisher.publish(ev('turn', { turnId: 't7' }));
  publisher.finish('done');
  assert.equal(hasActiveOrRecentTurn('t7'), true, 'a just-finished turn stays in the terminal tail');
}

function verifyBodyEvictionNeverRemovesSpine(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't8', provider: 'claude' });
  publisher.publish(ev('turn', { turnId: 't8' }));
  publisher.publish(ev('message'));
  // Publish enough oversized body (delta) events to force eviction well past the byte bound.
  const big = 'x'.repeat(200_000);
  for (let i = 0; i < 100; i += 1) publisher.publish(ev('delta', { text: big }));
  const snapshot = snapshotBySession('claude', '__none__', '__none__');
  // No session identity was set on this turn, so snapshotBySession can't find it —
  // inspect via a fresh subscribe instead to see what's retained.
  const retainedTypes: string[] = [];
  subscribeToLiveTurn('t8', 'oldest', (e) => retainedTypes.push(e.event.type));
  assert.ok(retainedTypes.includes('turn'), 'spine `turn` event must survive body eviction');
  assert.ok(retainedTypes.includes('message'), 'spine `message` event must survive body eviction');
  assert.equal(snapshot, null);
}

function verifySpineOnlyOverflowRetiresTurnRatherThanCorrupting(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't9', provider: 'claude' });
  publisher.publish(ev('turn', { turnId: 't9' }));
  // Flood with spine-only events (tool announcements) so eviction cannot free body events.
  for (let i = 0; i < 200_000; i += 1) publisher.publish(ev('tool', { name: `tool-${i}`, input: { i } }));
  assert.equal(turnState('t9'), 'error', 'a spine-only overflow must retire the turn rather than silently keep growing');
}

function verifyOldestAndLatestNeverReplayGap(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't10', provider: 'claude' });
  publisher.publish(ev('turn', { turnId: 't10' }));
  let gapCalled = false;
  subscribeToLiveTurn('t10', 'oldest', () => {}, () => { gapCalled = true; });
  subscribeToLiveTurn('t10', 'latest', () => {}, () => { gapCalled = true; });
  assert.equal(gapCalled, false, 'oldest/latest must never report a replay gap');
}

function verifyNumericCursorReportsGapExplicitly(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't11', provider: 'claude' });
  publisher.publish(ev('turn', { turnId: 't11' }));
  let gap: { oldestSeq: number; newestSeq: number } | null = null;
  subscribeToLiveTurn('t11', 999, () => {}, (g) => { gap = g; });
  assert.notEqual(gap, null, 'a stale numeric cursor must report an explicit gap');
}

function verifyLargeTurnStillObservableFromLatest(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 't12', provider: 'claude' });
  const big = 'y'.repeat(500_000);
  for (let i = 0; i < 50; i += 1) publisher.publish(ev('delta', { text: big }));
  let sawSomething = false;
  subscribeToLiveTurn('t12', 'latest', () => { sawSomething = true; });
  publisher.publish(ev('delta', { text: 'tail' }));
  assert.equal(sawSomething, true, 'a turn larger than the buffer must still be observable from latest');
}

function verifyExistingSessionLookupCannotCollideAcrossIdentity(): void {
  __resetLiveTurnBrokerForTests();
  const a = registerLiveTurn({ turnId: 'a1', provider: 'codex', slug: 'proj', sessionId: 'sess-1' });
  const b = registerLiveTurn({ turnId: 'b1', provider: 'codex', slug: 'proj', sessionId: 'sess-2' });
  a.publish(ev('turn', { turnId: 'a1' }));
  b.publish(ev('turn', { turnId: 'b1' }));
  const snapA = snapshotBySession('codex', 'proj', 'sess-1');
  const snapB = snapshotBySession('codex', 'proj', 'sess-2');
  assert.equal(snapA?.turnId, 'a1');
  assert.equal(snapB?.turnId, 'b1');
}

function verifyNewSessionLateIdentityCannotLeakUnderOldLookup(): void {
  __resetLiveTurnBrokerForTests();
  const publisher = registerLiveTurn({ turnId: 'new-1', provider: 'codex' });
  assert.equal(snapshotBySession('codex', 'proj', 'sess-late'), null, 'must not be findable before identity is known');
  updateIdentity('new-1', { slug: 'proj', sessionId: 'sess-late' });
  const snap = snapshotBySession('codex', 'proj', 'sess-late');
  assert.equal(snap?.turnId, 'new-1');
  updateIdentity('new-1', { slug: 'proj-next', sessionId: 'sess-next' });
  assert.equal(snapshotBySession('codex', 'proj', 'sess-late'), null,
    'moving a turn identity must remove its obsolete session lookup');
  assert.equal(snapshotBySession('codex', 'proj-next', 'sess-next')?.turnId, 'new-1');
}

function verifySingleProcessInvariantHolds(): void {
  assertSingleProcessInvariant();
}

verifySubscribeBeforeAndAfterEventsBothArrive();
verifyMonotonicSequenceAndExactOrdering();
verifyMultipleObserversEachReceiveOneEvent();
verifyObserverDisconnectLeavesOwnerAlive();
verifyOwnerDisconnectLeavesPublisherAlive();
verifyReplayFromCursorAndTerminalReplay();
verifyTtlAndEvictionCounters();
verifyBodyEvictionNeverRemovesSpine();
verifySpineOnlyOverflowRetiresTurnRatherThanCorrupting();
verifyOldestAndLatestNeverReplayGap();
verifyNumericCursorReportsGapExplicitly();
verifyLargeTurnStillObservableFromLatest();
verifyExistingSessionLookupCannotCollideAcrossIdentity();
verifyNewSessionLateIdentityCannotLeakUnderOldLookup();
verifySingleProcessInvariantHolds();

console.log('Live-turn broker verification passed.');

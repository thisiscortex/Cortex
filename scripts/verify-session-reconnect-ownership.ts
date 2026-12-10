import assert from 'node:assert/strict';
import { createRendererMessageSendGate } from '../components/SessionsApp';
import { GET as observeLiveTurn } from '../app/api/session/live-turn/route';
import {
  __resetLiveTurnBrokerForTests,
  registerLiveTurn,
  snapshotBySession,
  turnState,
  updateIdentity,
  type LiveTurnEnvelope,
} from '../lib/live-turn-broker';
import { applySessionStreamEvent, createInitialSessionStreamState } from '../lib/session-stream-reducer';
import type { SessionStreamEvent } from '../lib/session-stream-events';

const event = (type: string, extra: Record<string, unknown> = {}): SessionStreamEvent => ({ type, ...extra }) as SessionStreamEvent;

async function readReplay(response: Response): Promise<LiveTurnEnvelope[]> {
  assert.equal(response.status, 200);
  const text = await response.text();
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => JSON.parse(line) as LiveTurnEnvelope);
}

async function readAtLeast(response: Response, count: number): Promise<{ envelopes: LiveTurnEnvelope[]; reader: ReadableStreamDefaultReader<Uint8Array> }> {
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const envelopes: LiveTurnEnvelope[] = [];
  let buffer = '';
  while (envelopes.length < count) {
    const chunk = await reader.read();
    assert.equal(chunk.done, false, 'observer stream ended before the requested replay arrived');
    buffer += decoder.decode(chunk.value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) envelopes.push(JSON.parse(line) as LiveTurnEnvelope);
      newline = buffer.indexOf('\n');
    }
  }
  return { envelopes, reader };
}

function observerRequest(sessionId: string, from: string, signal?: AbortSignal): Request {
  return new Request(`http://127.0.0.1/api/session/live-turn?provider=codex&slug=project&sessionId=${sessionId}&from=${from}`, {
    headers: { accept: 'application/x-ndjson' },
    signal,
  });
}

// One synchronous lease owns every renderer POST. Navigation/reconnect can
// release or observe it, but repeated UI actions cannot create a second POST.
const gate = createRendererMessageSendGate();
let postCount = 0;
const send = (kind: 'draft' | 'existing', key: string) => {
  const lease = gate.tryAcquire(kind, key);
  if (lease) postCount += 1;
  return lease;
};
const first = send('existing', 'codex:project:a');
assert(first);
for (let index = 0; index < 20; index += 1) assert.equal(send('existing', 'codex:project:a'), null);
assert.equal(send('existing', 'codex:project:b'), null, 'a navigation render cannot bypass the active send lease');
assert.equal(postCount, 1);
assert.equal(gate.release(first), true, 'abort cleanup must release the exact first lease');
const second = send('existing', 'codex:project:b');
assert(second);
assert.equal(gate.release(first), false, 'late cleanup from the old navigation must not release the new send');
for (let index = 0; index < 20; index += 1) assert.equal(send('existing', 'codex:project:b'), null);
assert.equal(postCount, 2, 'double click/retry/reconnect attempts must not duplicate turn POSTs');
assert.equal(gate.release(second), true);

__resetLiveTurnBrokerForTests();
const a = registerLiveTurn({ turnId: 'turn-a', provider: 'codex', slug: 'project', sessionId: 'session-a' });
const b = registerLiveTurn({ turnId: 'turn-b', provider: 'codex', slug: 'project', sessionId: 'session-b' });
a.publish(event('turn', { turnId: 'turn-a' }));
a.publish(event('approval', { id: 'approval-a', kind: 'command', title: 'Approve A' }));
a.publish(event('steer_accepted', { clientMessageId: 'steer-a' }));
a.publish(event('delta', { text: 'A1' }));
b.publish(event('turn', { turnId: 'turn-b' }));
b.publish(event('delta', { text: 'B1' }));

const snapshotA = await observeLiveTurn(new Request('http://127.0.0.1/api/session/live-turn?provider=codex&slug=project&sessionId=session-a'));
const snapshotB = await observeLiveTurn(new Request('http://127.0.0.1/api/session/live-turn?provider=codex&slug=project&sessionId=session-b'));
assert.equal((await snapshotA.json()).turnId, 'turn-a');
assert.equal((await snapshotB.json()).turnId, 'turn-b');

const disconnect = new AbortController();
const firstResponse = await observeLiveTurn(observerRequest('session-a', 'oldest', disconnect.signal));
const firstRead = await readAtLeast(firstResponse, 4);
assert.deepEqual(firstRead.envelopes.map((value) => value.event.type), ['turn', 'approval', 'steer_accepted', 'delta']);
const lastSeq = firstRead.envelopes.at(-1)!.seq;
disconnect.abort();
await firstRead.reader.cancel().catch(() => undefined);
assert.equal(turnState('turn-a'), 'active', 'passive observer disconnect must not Stop its owner');

a.publish(event('delta', { text: 'A2' }));
const reconnectResponsePromise = observeLiveTurn(observerRequest('session-a', String(lastSeq)));
const reconnectResponse = await reconnectResponsePromise;
a.publish(event('steer_applied', { clientMessageId: 'steer-a', disposition: 'native' }));
a.publish(event('done', { reply: 'A1A2', sessionId: 'session-a', slug: 'project', model: 'fixture' }));
a.finish('done');
const replay = await readReplay(reconnectResponse);
assert.deepEqual(replay.map((value) => value.seq), [lastSeq + 1, lastSeq + 2, lastSeq + 3, lastSeq + 4]);
assert.equal(replay.at(-1)?.event.type, 'turn_finished');
assert.deepEqual(replay.map((value) => value.event.type), ['delta', 'steer_applied', 'done', 'turn_finished']);
assert.equal(replay.some((value) => value.turnId === 'turn-b'), false, 'reconnect must not receive another session');

let state = createInitialSessionStreamState();
for (const envelope of [...firstRead.envelopes, ...replay]) {
  state = applySessionStreamEvent(state, envelope.event, '/api/session/project/session-a?provider=codex').state;
}
assert.equal(state.pendingApproval?.id, 'approval-a');
assert.equal(state.pendingApproval?.url, '/api/session/project/session-a?provider=codex');
assert.equal(state.steeringState, 'idle');
assert.equal(state.terminal.kind, 'done');
assert.equal(snapshotBySession('codex', 'project', 'session-b')?.active, true, 'A terminal must not finish B');

const gap = await observeLiveTurn(observerRequest('session-b', '999'));
assert.equal(gap.status, 409);
assert.equal((await gap.json()).error, 'replay_gap');
assert.equal(turnState('turn-b'), 'active', 'replay gap must not Stop the owner');

updateIdentity('turn-b', { slug: 'project-next', sessionId: 'session-b-next' });
assert.equal(snapshotBySession('codex', 'project', 'session-b'), null, 'old identity must not alias the moved turn');
assert.equal(snapshotBySession('codex', 'project-next', 'session-b-next')?.turnId, 'turn-b');
b.publish(event('done', { reply: 'B1', sessionId: 'session-b-next', slug: 'project-next' }));
b.finish('done');

console.log('Session navigation/reconnect/approval/steer ownership verification passed with exactly two accepted renderer POST leases.');

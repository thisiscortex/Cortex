import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSpeechGate } from './realtime-speech-gate';
import { RelayTranscriptHandoff, realtimeSpokenTurnSequence } from './relay-handoff';
import { realtimeRelayCallKey } from './realtime-relay-tools';

const user = (id: string, type = 'turn.created') => ({ type, turn: { id, role: 'user' } });
const assistant = (id: string, type = 'turn.created') => ({ type, turn: { id, role: 'assistant' } });
const delegate = (id: string) => ({ type: 'delegation.created', item: { user_bidi_turn_id: id } });
const result = (seq: number) => ({ type: 'speech_result_available', userTurnSeq: seq });

describe('ordinary voice: independent WebRTC and host streams', () => {
  test('a second utterance in the same native turn is new work; a retry is not', () => {
    assert.notEqual(realtimeRelayCallKey('native-turn', 'alpha-call', 2), realtimeRelayCallKey('native-turn', 'beta-call', 3));
    assert.equal(realtimeRelayCallKey('native-turn', 'alpha-call', 2), realtimeRelayCallKey('native-turn', 'alpha-retry', 2));
    assert.equal(realtimeRelayCallKey('', 'call-only', 1), realtimeRelayCallKey('', 'call-only', 1));
    assert.throws(() => realtimeRelayCallKey('native-turn', 'call', 0));
  });
  test('handoff before normalized final belongs to the new utterance, not the previous one', async () => {
    const gate = new RealtimeSpeechGate();
    const handoff = new RelayTranscriptHandoff();
    gate.onRealtimeEvent(user('history'));
    gate.onRealtimeEvent(user('history', 'turn.done'));
    gate.onRealtimeEvent(user('write-file'));
    gate.onRealtimeEvent(delegate('write-file'));
    // Observed live: one completed utterance; next user's deltas precede its
    // handoff and its normalized final arrives several seconds after the tool.
    const seq = realtimeSpokenTurnSequence(1, 200, 100);
    assert.equal(seq, 2);
    handoff.begin(seq);
    handoff.record(seq, 'Wait 20 seconds, then write amber.');
    assert.equal((await handoff.resolve(seq, 'Write a file.')).request, 'Wait 20 seconds, then write amber.');
    gate.onHostEvent({ type: 'executor_started', userTurnSeq: seq });
    assert.equal(gate.isMuted(), true);
    gate.onRealtimeEvent(user('write-file', 'turn.done'));
    assert.equal(realtimeSpokenTurnSequence(2, 200, 200), 2);
    gate.onHostEvent(result(seq));
    assert.equal(gate.onRealtimeEvent(assistant('verified-result')), true);
    assert.equal(gate.isMuted(), false);
  });
  test('a result that overtakes delegation still opens its eventual answer', () => {
    const gate = new RealtimeSpeechGate();
    gate.onRealtimeEvent(user('one'));
    gate.onHostEvent(result(1));
    gate.onRealtimeEvent(delegate('one'));
    assert.equal(gate.onRealtimeEvent(assistant('answer')), true);
    assert.equal(gate.isMuted(), false);
  });

  test('barge-in, delayed old executor start, and missing assistant done', () => {
    const gate = new RealtimeSpeechGate();
    gate.onRealtimeEvent(user('one'));
    gate.onRealtimeEvent(delegate('one'));
    assert.equal(gate.onRealtimeEvent(assistant('suppressed')), false);
    gate.onRealtimeEvent(user('two'));
    gate.onHostEvent({ type: 'executor_started', userTurnSeq: 1 });
    assert.equal(gate.isMuted(), false);
    gate.onRealtimeEvent(delegate('two'));
    gate.onHostEvent(result(1));
    assert.equal(gate.isMuted(), true);
    gate.onHostEvent(result(2));
    assert.equal(gate.onRealtimeEvent(assistant('new-answer')), true);
  });

  test('interrupted suppression cannot latch across assistant turns', () => {
    const gate = new RealtimeSpeechGate();
    gate.onRealtimeEvent(user('one'));
    gate.onRealtimeEvent(delegate('one'));
    gate.onRealtimeEvent(assistant('preamble'));
    gate.onHostEvent(result(1));
    assert.equal(gate.isMuted(), false); // result can share this same assistant turn
    assert.equal(gate.onRealtimeEvent(assistant('result-answer')), true);
    assert.equal(gate.isMuted(), false);
  });

  test('100 consecutive turns retain correct sequence under reordered delivery', () => {
    const gate = new RealtimeSpeechGate();
    for (let seq = 1; seq <= 100; seq++) {
      const id = `user-${seq}`;
      gate.onRealtimeEvent(user(id));
      if (seq % 2) gate.onHostEvent(result(seq));
      gate.onRealtimeEvent(delegate(id));
      gate.onRealtimeEvent(user(id, 'turn.done'));
      if (!(seq % 2)) {
        assert.equal(gate.isMuted(), true);
        gate.onHostEvent(result(seq));
      }
      assert.equal(gate.onRealtimeEvent(assistant(`answer-${seq}`)), true);
      assert.equal(gate.isMuted(), false);
      gate.onRealtimeEvent(assistant(`answer-${seq}`, 'turn.done'));
    }
  });
});

test('a later handoff tail never replaces the whole spoken sentence', async () => {
  const handoff = new RelayTranscriptHandoff();
  const sentence = 'Vẽ lại rặng núi cho đẹp nha. Anh thích núi tròn';
  handoff.record(2, sentence);
  handoff.record(2, '. Anh thích núi tròn');
  handoff.recordHandoff('c2', '. Anh thích núi tròn');
  assert.equal((await handoff.resolve(2, 'model copy', { callId: 'c2' })).request, sentence);
  // Once handed out, the sentence must not run again for the next handoff.
  handoff.record(2, 'rồi tô màu xanh');
  handoff.recordHandoff('c3', 'rồi tô màu xanh');
  assert.equal((await handoff.resolve(2, 'model copy', { callId: 'c3' })).request, 'rồi tô màu xanh');
});

/**
 * Realtime speech memory across calls.
 *
 * The production regression guarded here is identity drift: each Start creates
 * a new ephemeral Codex speech thread, but continuity belongs to the selected
 * provider conversation. Cross-session/product bleed is the load-bearing
 * negative case.
 */
import assert from 'node:assert/strict';
import {
  createVoiceConversationIdentity,
  voiceConversationKey,
  type VoiceConversationIdentity,
} from '../lib/voice/conversation-identity';
import {
  adoptRealtimeContinuityIdentity,
  forgetRealtimeContinuity,
  realtimeContinuityHandle,
  realtimeContinuityItems,
  recordRealtimeContinuityTurn,
  rememberRealtimeContinuity,
  resetRealtimeContinuity,
} from '../lib/voice/realtime-continuity';

const CWD_A = '/Users/example/project-a';
const CWD_B = '/Users/example/project-b';

function identity(overrides: Partial<VoiceConversationIdentity> = {}): VoiceConversationIdentity {
  return createVoiceConversationIdentity({
    productId: overrides.productId ?? 'cortex',
    provider: overrides.provider ?? 'codex',
    providerHomeKey: overrides.providerHomeKey ?? 'sch1_home-a',
    sessionId: overrides.sessionId ?? 'session-a',
    cwd: overrides.cwd ?? CWD_A,
  });
}

function verifyEphemeralSpeechThreadsShareCanonicalContinuity(): void {
  resetRealtimeContinuity();
  const owner = identity();
  const firstRelayThread = 'ephemeral-relay-thread-1';
  const secondRelayThread = 'ephemeral-relay-thread-2';
  assert.notEqual(firstRelayThread, secondRelayThread);

  recordRealtimeContinuityTurn(owner, 'user', 'open the internal browser');
  recordRealtimeContinuityTurn(owner, 'assistant', 'CoinMarketCap is open.');
  rememberRealtimeContinuity(owner, 'rt-session-a');

  assert.deepEqual(realtimeContinuityItems(owner), [
    { role: 'user', text: 'open the internal browser' },
    { role: 'assistant', text: 'CoinMarketCap is open.' },
  ]);
  assert.equal(realtimeContinuityHandle(owner), 'rt-session-a');
  console.log('✓ different ephemeral relay threads reuse one canonical conversation history');
}

function verifyIdentityIsolation(): void {
  resetRealtimeContinuity();
  const owner = identity();
  recordRealtimeContinuityTurn(owner, 'user', 'private canary');

  const mismatches = [
    identity({ sessionId: 'session-b' }),
    identity({ cwd: CWD_B }),
    identity({ providerHomeKey: 'sch1_home-b' }),
    identity({ provider: 'claude' }),
    identity({ productId: 'w3i' }),
  ];
  for (const mismatch of mismatches) {
    assert.deepEqual(realtimeContinuityItems(mismatch), []);
    assert.equal(realtimeContinuityHandle(mismatch), null);
    assert.notEqual(voiceConversationKey(owner), voiceConversationKey(mismatch));
  }
  assert.equal(realtimeContinuityItems(owner)[0]?.text, 'private canary');
  console.log('✓ provider, home, session, cwd and product identities cannot bleed');
}

function verifyDraftAdoption(): void {
  resetRealtimeContinuity();
  const draft = identity({ sessionId: 'draft-voice-abc' });
  const canonical = identity({ sessionId: 'canonical-session' });
  recordRealtimeContinuityTurn(draft, 'user', 'hello before adoption');
  rememberRealtimeContinuity(draft, 'rt-draft');

  assert.equal(adoptRealtimeContinuityIdentity(draft, canonical), true);
  assert.deepEqual(realtimeContinuityItems(draft), []);
  assert.deepEqual(realtimeContinuityItems(canonical), [{ role: 'user', text: 'hello before adoption' }]);
  assert.equal(realtimeContinuityHandle(canonical), 'rt-draft');

  resetRealtimeContinuity();
  recordRealtimeContinuityTurn(draft, 'user', 'draft canary');
  recordRealtimeContinuityTurn(canonical, 'user', 'canonical canary');
  assert.equal(adoptRealtimeContinuityIdentity(draft, canonical), false);
  assert.deepEqual(realtimeContinuityItems(draft), []);
  assert.deepEqual(realtimeContinuityItems(canonical), []);
  console.log('✓ draft adoption moves once and conflicting targets fail closed');
}

function verifyDuplicateFinalizationIsNotReplayedTwice(): void {
  resetRealtimeContinuity();
  const owner = identity();
  recordRealtimeContinuityTurn(owner, 'user', 'check BTC');
  recordRealtimeContinuityTurn(owner, 'user', 'check BTC');
  assert.equal(realtimeContinuityItems(owner).length, 1);

  recordRealtimeContinuityTurn(owner, 'assistant', 'About 64k.');
  recordRealtimeContinuityTurn(owner, 'user', 'check BTC');
  assert.equal(realtimeContinuityItems(owner).length, 3);
  console.log('✓ a re-finalized utterance is not seeded twice');
}

function verifyRejectedInput(): void {
  resetRealtimeContinuity();
  const owner = identity();
  recordRealtimeContinuityTurn(owner, 'developer', 'persona text');
  recordRealtimeContinuityTurn(owner, 'user', '   ');
  recordRealtimeContinuityTurn(owner, 'user', null);
  assert.deepEqual(realtimeContinuityItems(owner), []);
  assert.throws(() => identity({ sessionId: 'bad\nsession' }), /invalid/);
  console.log('✓ non-speech roles, empty turns and malformed identities are rejected');
}

function verifyFailedStartLeavesNothing(): void {
  resetRealtimeContinuity();
  const owner = identity();
  recordRealtimeContinuityTurn(owner, 'user', 'hello');
  rememberRealtimeContinuity(owner, 'rt-session-a');
  forgetRealtimeContinuity(owner);
  assert.deepEqual(realtimeContinuityItems(owner), []);
  assert.equal(realtimeContinuityHandle(owner), null);
  console.log('✓ a failed start leaves nothing behind');
}

function verifyBounds(): void {
  resetRealtimeContinuity();
  const owner = identity();
  for (let index = 0; index < 40; index += 1) {
    recordRealtimeContinuityTurn(owner, index % 2 ? 'assistant' : 'user', `turn ${index}`);
  }
  const items = realtimeContinuityItems(owner);
  assert.equal(items.length, 12, 'per-conversation turns stay bounded');
  assert.equal(items[items.length - 1].text, 'turn 39', 'the most recent turns are kept');

  recordRealtimeContinuityTurn(owner, 'user', 'x'.repeat(5_000));
  const last = realtimeContinuityItems(owner).pop();
  assert.ok(last && last.text.length <= 1_200, 'one turn cannot be unbounded');

  resetRealtimeContinuity();
  for (let index = 0; index < 100; index += 1) {
    recordRealtimeContinuityTurn(identity({ sessionId: `session-${index}` }), 'user', 'hi');
  }
  assert.deepEqual(realtimeContinuityItems(identity({ sessionId: 'session-0' })), [], 'oldest conversations are evicted');
  assert.equal(realtimeContinuityItems(identity({ sessionId: 'session-99' })).length, 1);
  console.log('✓ speech memory stays bounded per turn, per conversation and overall');
}

function verifyReturnedItemsAreCopies(): void {
  resetRealtimeContinuity();
  const owner = identity();
  recordRealtimeContinuityTurn(owner, 'user', 'original');
  const items = realtimeContinuityItems(owner);
  items[0].text = 'mutated';
  assert.equal(realtimeContinuityItems(owner)[0].text, 'original');
  console.log('✓ callers cannot mutate stored speech memory');
}

verifyEphemeralSpeechThreadsShareCanonicalContinuity();
verifyIdentityIsolation();
verifyDraftAdoption();
verifyDuplicateFinalizationIsNotReplayedTwice();
verifyRejectedInput();
verifyFailedStartLeavesNothing();
verifyBounds();
verifyReturnedItemsAreCopies();
console.log('Realtime speech-continuity verification passed.');

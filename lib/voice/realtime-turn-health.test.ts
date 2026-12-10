import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeTurnHealth, type VoiceTurnStall } from './realtime-turn-health';

type Options = ConstructorParameters<typeof RealtimeTurnHealth>[0];
function fixture(extra: Partial<Options> = {}) {
  const state = { enabled: true, work: false, ended: false, packets: 100,
    level: 0.006958, energy: 1, energyStep: 0.000052, packetStep: 49 };
  const failures: VoiceTurnStall[] = [];
  const health = new RealtimeTurnHealth({
    enabled: () => state.enabled && !state.work,
    inputTrackEnded: () => state.ended,
    sample: async () => ({ captureAudioLevel: state.level,
      captureTotalAudioEnergy: state.energy += state.energyStep,
      outboundPacketsSent: state.packets += state.packetStep }),
    onStall: reason => { failures.push(reason); return true; },
    ...extra,
  });
  return { health, failures, state, at: Date.now() };
}
function user(f: ReturnType<typeof fixture>, id = 'u1', at = f.at) {
  f.health.onRealtimeEvent({ type: 'turn.created', turn: { role: 'user', id } }, true, at);
  f.health.onRealtimeEvent({ type: 'input_transcript.added', item: { text: 'An unfinished utterance' } }, true, at);
}
async function sampleTwice(f: ReturnType<typeof fixture>, at: number) {
  await f.health.check(at);
  await f.health.check(at + 1_000);
}

test('missing endpoint with quiet capture and continuing RTP reports once, without replaying words', async () => {
  const f = fixture();
  try {
    user(f);
    await sampleTwice(f, f.at + 20_001);
    assert.deepEqual(f.failures, ['input_endpoint_stalled']);
    await f.health.check(f.at + 60_000);
    assert.equal(f.failures.length, 1);
  } finally { f.health.stop(); }
});

test('a terminal capture is detected even while idle and stale energy is nonzero', async () => {
  const f = fixture();
  try {
    f.state.ended = true;
    f.state.level = 0.5;
    f.state.energyStep = 0.25;
    await sampleTwice(f, f.at);
    assert.deepEqual(f.failures, ['input_transport_stalled']);
  } finally { f.health.stop(); }
});

test('a long running/queued executor has no automatic speech-recovery deadline', async () => {
  const f = fixture();
  try {
    user(f);
    f.health.onRealtimeEvent({ type: 'delegation.created' }, true, f.at);
    f.state.work = true;
    await sampleTwice(f, f.at + 3_600_000);
    assert.equal(f.failures.length, 0);
    f.state.work = false;
    f.health.onHostEvent({ type: 'speech_result_available', userTurnSeq: 1 }, f.at + 3_600_001);
    f.health.onRealtimeEvent({ type: 'output_transcript.added', item: { text: 'Verified result.' } }, true, f.at + 3_600_100);
    await sampleTwice(f, f.at + 7_200_000);
    assert.equal(f.failures.length, 0);
  } finally { f.health.stop(); }
});

test('late normalized final cannot turn a ready-but-unspoken result back into an endless tool wait', async () => {
  const f = fixture();
  try {
    user(f);
    f.health.onRealtimeEvent({ type: 'delegation.created' }, true, f.at);
    f.health.onHostEvent({ type: 'speech_result_available', userTurnSeq: 1 }, f.at + 1_000);
    f.health.onRealtimeEvent({ type: 'turn.done', turn: { role: 'user', id: 'u1' } }, true, f.at + 2_000);
    await sampleTwice(f, f.at + 22_001);
    assert.deepEqual(f.failures, ['speech_response_stalled']);
  } finally { f.health.stop(); }
});

test('manual Mute/Deaf and contradictory capture evidence prevent automatic recovery', async () => {
  const f = fixture();
  try {
    user(f);
    f.state.enabled = false;
    await sampleTwice(f, f.at + 30_000);
    assert.equal(f.failures.length, 0);
    f.state.enabled = true;
    f.state.level = 0.001;
    f.state.energyStep = 0.3;
    await sampleTwice(f, f.at + 40_000);
    assert.equal(f.failures.length, 0, 'instant quiet level does not override recent speech energy');
    f.health.onRealtimeEvent({ type: 'output_transcript.added', item: { text: 'Reply generated while Deaf.' } }, true, f.at + 42_000);
    f.health.onHostEvent({ type: 'transcript', role: 'user', delta: 'delayed duplicate' }, f.at + 43_000);
    await sampleTwice(f, f.at + 80_000);
    assert.equal(f.failures.length, 0);
  } finally { f.health.stop(); }
});

test('new speech or Stop invalidates an asynchronous capture sample', async () => {
  for (const action of ['speech', 'stop']) {
    let release!: (sample: { captureAudioLevel: number; captureTotalAudioEnergy: number; outboundPacketsSent: number }) => void;
    let held = false;
    const stats = { captureAudioLevel: 0.001, captureTotalAudioEnergy: 1, outboundPacketsSent: 100 };
    const f = fixture({ sample: () => held ? new Promise(resolve => { release = resolve; }) : Promise.resolve(stats) });
    try {
      user(f);
      await f.health.check(f.at + 20_001);
      held = true;
      const pending = f.health.check(f.at + 21_001);
      if (action === 'speech') user(f, 'u2', f.at + 21_001);
      else f.health.stop();
      release(stats);
      await pending;
      assert.equal(f.failures.length, 0);
    } finally { f.health.stop(); }
  }
});

test('server-busy rejection retries safely instead of losing the routing watchdog', async () => {
  let attempts = 0;
  const f = fixture({ onStall: () => ++attempts > 1 });
  try {
    user(f);
    f.health.onRealtimeEvent({ type: 'delegation.created' }, true, f.at);
    await sampleTwice(f, f.at + 60_001);
    assert.equal(attempts, 1);
    await sampleTwice(f, f.at + 64_002);
    assert.equal(attempts, 2);
  } finally { f.health.stop(); }
});

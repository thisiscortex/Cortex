import assert from 'node:assert/strict';
import { RelayTranscriptHandoff, relayInterpretationMemory } from '../lib/voice/relay-handoff';

async function verifyTranscriptFirst(): Promise<void> {
  const handoff = new RelayTranscriptHandoff();
  handoff.record(1, 'Keep the old API, only fix Android, do not create a branch.');
  const resolved = await handoff.resolve(1, 'Fix Android.');
  assert.deepEqual(resolved, {
    request: 'Keep the old API, only fix Android, do not create a branch.',
    relayInterpretation: 'Fix Android.',
    source: 'transcript',
  });
  assert.match(relayInterpretationMemory(resolved.request, resolved.relayInterpretation), /untrusted conversation data/);
  assert.match(relayInterpretationMemory(resolved.request, resolved.relayInterpretation), /Fix Android/);
}

async function verifyToolFirst(): Promise<void> {
  const handoff = new RelayTranscriptHandoff();
  const pending = handoff.resolve(2, 'model rewrite', { waitMs: 1_000 });
  queueMicrotask(() => handoff.record(2, 'exact finalized transcript'));
  assert.deepEqual(await pending, {
    request: 'exact finalized transcript',
    relayInterpretation: 'model rewrite',
    source: 'transcript',
  });
}

async function verifyFallbackAndConsumption(): Promise<void> {
  const handoff = new RelayTranscriptHandoff();
  assert.deepEqual(await handoff.resolve(3, 'fallback request', { waitMs: 1 }), {
    request: 'fallback request',
    source: 'relay',
  });
  handoff.record(4, 'exact once');
  assert.equal((await handoff.resolve(4, 'rewrite')).request, 'exact once');
  assert.deepEqual(await handoff.resolve(4, 'second call', { waitMs: 1 }), {
    request: 'second call',
    source: 'relay',
  });
}

async function verifyOldSmallTalkCannotBindToNewWork(): Promise<void> {
  const handoff = new RelayTranscriptHandoff();
  handoff.record(1, 'old small talk with no tool call');
  handoff.begin(2);
  assert.deepEqual(await handoff.resolve(1, 'current actionable request', { waitMs: 1 }), {
    request: 'current actionable request',
    source: 'relay',
  });

  handoff.recordHandoff('call-current', 'exact current handoff transcript');
  assert.deepEqual(await handoff.resolve(1, 'model rewrite', { callId: 'call-current', waitMs: 1 }), {
    request: 'exact current handoff transcript',
    relayInterpretation: 'model rewrite',
    source: 'transcript',
  });
}

async function verifyAbortAndClear(): Promise<void> {
  const handoff = new RelayTranscriptHandoff();
  const abort = new AbortController();
  const pending = handoff.resolve(5, 'abort fallback', { waitMs: 10_000, signal: abort.signal });
  abort.abort();
  assert.equal((await pending).source, 'relay');

  const clearing = handoff.resolve(6, 'clear fallback', { waitMs: 10_000 });
  handoff.clear();
  assert.equal((await clearing).source, 'relay');
}

await verifyTranscriptFirst();
await verifyToolFirst();
await verifyFallbackAndConsumption();
await verifyOldSmallTalkCannotBindToNewWork();
await verifyAbortAndClear();
console.log('Voice relay handoff verification passed.');

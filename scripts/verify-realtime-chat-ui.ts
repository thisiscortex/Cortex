#!/usr/bin/env bun
import assert from 'node:assert/strict';
import type { ChatMessage } from '../lib/types';
import {
  addNonVoiceTranscriptMarker,
  addVoiceMessageBaselineCounts,
  emptyRealtimeVoiceUiState,
  isRealtimeVoiceRunCurrent,
  isRealtimeTranscriptRefreshCurrent,
  mergeRealtimeTranscriptText,
  mergeRealtimeVoiceOverlay,
  preserveLatestNonVoiceTurnOrigin,
  preserveRealtimeVoiceForConversationChange,
  realtimeVoiceOwnedByConversation,
  removeNonVoiceTranscriptMarker,
  realtimeVoiceOverlayInsertionIndex,
  realtimeVoiceUiReducer,
  voiceMessageIdentityCounts,
  type RealtimeVoiceUiInput,
  type RealtimeVoiceUiState,
  type VoiceTurn,
} from '../lib/voice/realtime-ui';

function apply(state: RealtimeVoiceUiState, ...inputs: RealtimeVoiceUiInput[]): RealtimeVoiceUiState {
  return inputs.reduce(realtimeVoiceUiReducer, state);
}

function normalized(seq: number, event: Record<string, unknown>): RealtimeVoiceUiInput {
  return { kind: 'normalized', event: { ...event, seq, type: String(event.type || '') } };
}

function raw(event: Record<string, unknown>): RealtimeVoiceUiInput {
  return { kind: 'raw', event };
}

function verifyMeasuredTranscriptAndBargeIn(): void {
  let state = apply(emptyRealtimeVoiceUiState(), { kind: 'call_started' });
  state = apply(state,
    raw({ type: 'input_transcript.added', item: { type: 'input_transcript', text: ' Please' } }),
    normalized(1, { type: 'transcript', role: 'user', delta: ' Please' }),
    normalized(2, { type: 'transcript', role: 'user', delta: ' check' }),
    normalized(3, {
      type: 'item',
      item: {
        type: 'handoff_request',
        handoff_id: 'handoff-1',
        input_transcript: 'Please check',
      },
    }),
    raw({ type: 'turn.done', turn: { role: 'user', transcript: ' Please check' } }),
  );
  const userTurns = state.turns.filter((turn) => turn.role === 'user');
  assert.equal(userTurns.length, 1, 'raw + normalized + handoff views must produce one user bubble');
  assert.equal(userTurns[0].text, 'Please check');
  assert.equal(userTurns[0].status, 'final');

  const beforeReplay = state;
  state = apply(state, normalized(3, {
    type: 'item',
    item: { type: 'handoff_request', handoff_id: 'handoff-1', input_transcript: 'Please check' },
  }));
  assert.strictEqual(state, beforeReplay, 'a replayed normalized seq must be ignored');

  state = apply(state,
    raw({ type: 'output_transcript.added', item: { type: 'output_transcript', text: ' Got it' } }),
    raw({ type: 'output_transcript.added', item: { type: 'output_transcript', text: ', checking' } }),
    raw({ type: 'output_transcript.added', item: { type: 'output_transcript', text: ' now.' } }),
    // Delayed SSE mirrors of the same data-channel chunks must not duplicate.
    normalized(4, { type: 'transcript', role: 'assistant', delta: ' Got it' }),
    normalized(5, { type: 'transcript', role: 'assistant', delta: ', checking' }),
    normalized(6, { type: 'transcript', role: 'assistant', delta: ' now.' }),
    raw({ type: 'session.context.appended' }),
  );
  const firstAssistant = state.turns.filter((turn) => turn.role === 'assistant');
  assert.equal(firstAssistant.length, 1);
  assert.equal(firstAssistant[0].text, ' Got it, checking now.');
  assert.equal(firstAssistant[0].status, 'final');

  state = apply(state,
    raw({ type: 'output_transcript.added', item: { type: 'output_transcript', text: 'This will be interrupted' } }),
    raw({ type: 'input_audio_buffer.speech_started' }),
  );
  const interrupted = state.turns.filter((turn) => turn.role === 'assistant').at(-1);
  assert.equal(interrupted?.status, 'final', 'barge-in must finalize the interrupted assistant row in place');
  assert.equal(state.rawInputTurnActive, true);
}

function verifyHandoffClosesPriorAssistantWithoutRawBoundary(): void {
  let state = apply(emptyRealtimeVoiceUiState(), { kind: 'call_started', relayMode: true });
  state = apply(state,
    normalized(1, { type: 'transcript', role: 'assistant', delta: 'Opened CoinMarketCap successfully.' }),
    // The measured failure omitted/reordered raw speech_started here. The
    // authoritative handoff must still separate the old answer from this turn.
    normalized(2, {
      type: 'item',
      item: {
        type: 'handoff_request',
        handoff_id: 'bitcoin-price-handoff',
        input_transcript: 'Check the current Bitcoin price',
      },
    }),
    normalized(3, { type: 'transcript', role: 'assistant', delta: 'Bitcoin is $64,482.25.' }),
  );

  const assistantTurns = state.turns.filter((turn) => turn.role === 'assistant');
  assert.equal(assistantTurns.length, 2,
    'a new handoff must not append its result to the previous assistant bubble');
  assert.equal(assistantTurns[0].text, 'Opened CoinMarketCap successfully.');
  assert.equal(assistantTurns[0].status, 'final');
  assert.equal(assistantTurns[1].text, 'Bitcoin is $64,482.25.');
  assert.equal(assistantTurns[1].status, 'streaming');
  assert.deepEqual(state.turns.map((turn) => turn.role), ['assistant', 'user', 'assistant'],
    'the authoritative handoff must preserve old-answer → new-user → new-answer chronology');
}

function verifyRelayFilteringAndAlias(): RealtimeVoiceUiState {
  const spoken = 'Check the canary and report violet falcon seven-three';
  const delegated = 'Check the canary in the current workspace and report "violet falcon seven-three".';
  let state = apply(emptyRealtimeVoiceUiState(), { kind: 'call_started', relayMode: true });
  state = apply(state,
    normalized(1, {
      type: 'item',
      sourceMethod: 'thread/realtime/itemAdded',
      item: { type: 'handoff_request', handoff_id: 'handoff-relay', input_transcript: spoken },
    }),
    normalized(2, {
      type: 'item',
      sourceMethod: 'item/started',
      item: {
        type: 'dynamicToolCall',
        id: 'relay-call',
        namespace: 'cortex_relay',
        tool: 'execute_task',
        arguments: { request: delegated },
      },
    }),
    normalized(3, { type: 'turn_started', turnId: 'relay-turn' }),
    normalized(4, { type: 'item', item: { type: 'reasoning', id: 'relay-reasoning', text: 'transport thought' } }),
    normalized(5, { type: 'delta', itemId: 'relay-answer', text: 'transport answer' }),
    normalized(6, {
      type: 'executor_started',
      callId: 'executor-call',
      voiceTurnId: 'voice-turn-1',
      slug: 'project',
      sessionId: 'provider-session',
      startedAt: 1_000,
    }),
    normalized(7, {
      type: 'executor_event',
      event: { type: 'tool', name: 'read_file', input: { path: 'canary.txt' } },
    }),
    normalized(8, {
      type: 'executor_event',
      event: { type: 'thinking', text: 'Inspecting the canary' },
    }),
    normalized(9, { type: 'executor_completed', callId: 'executor-call' }),
    normalized(10, { type: 'item', item: { type: 'agentMessage', id: 'relay-answer', text: 'relay final' } }),
    normalized(11, { type: 'turn_completed', turnId: 'relay-turn' }),
  );

  assert.deepEqual(state.turns[0].aliases, [delegated], 'suppressed relay request must remain as a hidden provider-row alias');
  assert.equal(state.workGroups.length, 1, 'only delegated executor work may create a work chip');
  assert.deepEqual(state.workGroups[0].entries.map((entry) => entry.kind), ['tool', 'thinking']);
  assert.equal(state.workGroups[0].status, 'final');
  assert.equal(state.workGroups[0].startedAt, 1_000);
  assert.equal(state.workGroups[0].latestStep, 'Analyzing');
  assert.equal(state.workGroups[0].voiceTurnId, 'voice-turn-1');
  assert.equal(state.workGroups[0].sessionId, 'provider-session');
  assert.equal(typeof state.workGroups[0].completedAt, 'number');
  assert.equal(state.workGroups[0].entries.some((entry) => (
    entry.kind !== 'tool' && /transport|relay final/.test(entry.text)
  )), false, 'outer relay reasoning and answer must stay hidden');

  const snapshot = JSON.stringify(state);
  state = apply(state, normalized(7, {
    type: 'executor_event',
    event: { type: 'tool', name: 'read_file', input: { path: 'canary.txt' } },
  }));
  assert.equal(JSON.stringify(state), snapshot, 'replayed executor events must be idempotent');
  return state;
}

function verifyRelayQueueLifecycle(): void {
  let state = apply(emptyRealtimeVoiceUiState(), { kind: 'call_started', relayMode: true });
  state = apply(state,
    normalized(1, { type: 'executor_queued', turnId: 'queued-turn', callId: 'queued-call', startedAt: 10 }),
  );
  assert.equal(state.workGroups[0].workState, 'queued');
  assert.equal(state.activeWorkGroupId, 'executor_started:queued-call');

  state = apply(state,
    normalized(2, {
      type: 'executor_started',
      turnId: 'queued-turn',
      callId: 'queued-call',
      voiceTurnId: 'voice:queued-turn',
      startedAt: 20,
    }),
    normalized(3, {
      type: 'turn_control',
      voiceTurnId: 'voice:queued-turn',
      event: { type: 'stop_requested' },
    }),
  );
  assert.equal(state.workGroups.length, 1, 'queued and started events for one call must reuse one chip');
  assert.equal(state.workGroups[0].workState, 'stopping');
  assert.equal(state.workGroups[0].startedAt, 20);

  state = apply(state, normalized(4, { type: 'executor_completed', callId: 'queued-call' }));
  assert.equal(state.workGroups[0].status, 'final');
  assert.equal(typeof state.workGroups[0].completedAt, 'number');

  let active = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started', relayMode: true },
    normalized(1, { type: 'executor_started', callId: 'active-call', voiceTurnId: 'voice:active' }),
  );
  active = apply(active, normalized(2, { type: 'executor_completed', callId: 'missing-queued-call' }));
  assert.equal(active.workGroups[0].status, 'streaming',
    'a stale completion for an unobserved queued job must not finalize current work');
}

function verifyRelayAliasFifo(): void {
  const relayItem = (id: string) => ({
    type: 'dynamicToolCall',
    id,
    namespace: 'cortex_relay',
    tool: 'execute_task',
    arguments: { request: 'normalized repeated request' },
  });
  let state = apply(emptyRealtimeVoiceUiState(), { kind: 'call_started', relayMode: true });
  state = apply(state,
    normalized(1, { type: 'item', item: { type: 'handoff_request', handoff_id: 'h1', input_transcript: 'repeat' } }),
    normalized(2, { type: 'item', item: { type: 'handoff_request', handoff_id: 'h2', input_transcript: 'repeat' } }),
    normalized(3, { type: 'item', item: relayItem('relay-1') }),
    normalized(4, { type: 'item', item: relayItem('relay-1') }),
    normalized(5, { type: 'item', item: relayItem('relay-2') }),
  );
  assert.deepEqual(state.turns.map((turn) => turn.aliasKeys), [['item:relay-1'], ['item:relay-2']]);
  assert.deepEqual(state.turns.map((turn) => turn.aliases), [
    ['normalized repeated request'],
    ['normalized repeated request'],
  ], 'same-text relay requests must attach FIFO by tool-call identity');
}

function verifyRelayExecutorMessageChronology(): void {
  let state = apply(emptyRealtimeVoiceUiState(), { kind: 'call_started', relayMode: true });
  state = apply(state,
    normalized(1, {
      type: 'item',
      item: { type: 'handoff_request', handoff_id: 'chronology-handoff', input_transcript: 'Do the task' },
    }),
    normalized(2, { type: 'executor_started', callId: 'chronology-executor' }),
    normalized(3, { type: 'executor_event', event: { type: 'message' } }),
    normalized(4, { type: 'executor_delta', text: 'First commentary.' }),
    normalized(5, {
      type: 'executor_event',
      event: { type: 'tool', name: 'Read', input: { path: 'canary.txt' } },
    }),
    normalized(6, { type: 'executor_event', event: { type: 'message' } }),
    normalized(7, { type: 'executor_delta', text: 'Final result.' }),
    normalized(8, { type: 'executor_completed', callId: 'chronology-executor' }),
  );

  const progress = state.workGroups[0].entries
    .flatMap((entry) => entry.kind === 'progress' ? [entry.text] : []);
  assert.deepEqual(progress, ['First commentary.', 'Final result.'],
    'provider message boundaries must keep separate Claude bubbles from being concatenated');

  const merged = mergeRealtimeVoiceOverlay([
    { role: 'user', text: 'Do the task' },
    {
      role: 'assistant',
      text: 'First commentary.',
      toolUses: [{ name: 'Read', input: { path: 'canary.txt' } }],
    },
    { role: 'assistant', text: 'Final result.' },
  ], new Map(), state.turns, state.workGroups);
  assert.equal(merged.messages?.[1].voiceOrder, 4,
    'the first canonical Claude bubble must recover its original event order');
  assert.equal(merged.messages?.[2].voiceOrder, 7,
    'the final canonical Claude bubble must recover its original event order');
  assert.equal(merged.remainingWorkGroups.length, 0,
    'the completed provider transcript must retire its ephemeral work group');
  assert.equal(realtimeVoiceOverlayInsertionIndex(merged.messages || [], 9), 3,
    'a later GPT voice response must render after Claude final text');
}

function verifyProviderReconciliation(relayState: RealtimeVoiceUiState): void {
  const baseline: ChatMessage[] = [{ role: 'user', text: 'Typed before the call', timestamp: 'before' }];
  const canonical: ChatMessage[] = [
    baseline[0],
    {
      role: 'user',
      text: 'Check the canary in the current workspace and report "violet falcon seven-three".',
      timestamp: 'provider-user',
    },
    { role: 'user', text: 'Typed while voice is active', timestamp: 'typed-live', voice: false },
    {
      role: 'assistant',
      text: 'Provider final result',
      toolUses: [{ name: 'read_file', input: { path: 'canary.txt' } }],
      timestamp: 'provider-work',
    },
  ];
  const merged = mergeRealtimeVoiceOverlay(
    canonical,
    voiceMessageIdentityCounts(baseline),
    relayState.turns,
    relayState.workGroups,
  );
  assert.equal(merged.messages?.[0].voice, undefined, 'baseline typed rows must not be reclassified');
  assert.equal(merged.messages?.[1].voice, true, 'relay alias must consume and mark the canonical provider user row');
  assert.equal(merged.messages?.[2].voice, false, 'an unrelated typed row during the call must not get a microphone avatar');
  assert.equal(merged.messages?.[3].voice, true, 'canonical delegated work must consume the live work overlay');
  assert.equal(merged.remainingTurns.length, 0, 'the spoken spelling must disappear after its relay alias persists');
  assert.equal(merged.remainingWorkGroups.length, 0, 'one canonical match must retire the complete final live work chip');
  const spokenOrder = merged.messages?.[1].voiceOrder;
  const workOrder = merged.messages?.[3].voiceOrder;
  assert.equal(typeof spokenOrder, 'number');
  assert.equal(typeof workOrder, 'number');
  const acknowledgementOrder = ((spokenOrder as number) + (workOrder as number)) / 2;
  assert.equal(
    realtimeVoiceOverlayInsertionIndex(merged.messages || [], acknowledgementOrder),
    3,
    'a partially persisted spoken acknowledgement must stay before its later canonical work anchor',
  );

  const escapedTurn: VoiceTurn = {
    callId: 4,
    seq: 1,
    order: 1,
    role: 'user',
    text: 'yes & continue',
    status: 'final',
  };
  const wrapped: ChatMessage[] = [{
    role: 'user',
    text: '<realtime_delegation><input>yes &amp; continue</input><transcript_delta>user: yes</transcript_delta></realtime_delegation>',
  }];
  const wrapperMerge = mergeRealtimeVoiceOverlay(wrapped, new Map(), [escapedTurn], []);
  assert.equal(wrapperMerge.messages?.[0].voice, true, 'native rollout wrappers must XML-decode before matching');
  assert.equal(wrapperMerge.remainingTurns.length, 0);

  const repeated: VoiceTurn[] = [1, 2].map((seq) => ({
    callId: 5,
    seq,
    order: seq,
    role: 'user' as const,
    text: 'yes',
    status: 'final' as const,
  }));
  const fifo = mergeRealtimeVoiceOverlay([{ role: 'user', text: 'yes' }], new Map(), repeated, []);
  assert.equal(fifo.remainingTurns.length, 1, 'one persisted repeated phrase may consume only one FIFO voice turn');
  assert.equal(fifo.remainingTurns[0].seq, 2);

  const historyBaseline = voiceMessageIdentityCounts([{ role: 'user', text: 'Typed before call', timestamp: 'baseline' }]);
  const withPrependedHistory = addVoiceMessageBaselineCounts(historyBaseline, [
    { role: 'user', text: 'yes', timestamp: 'old-history' },
  ]);
  const currentWithHistory: ChatMessage[] = [
    { role: 'user', text: 'yes', timestamp: 'old-history' },
    { role: 'user', text: 'Typed before call', timestamp: 'baseline' },
    { role: 'user', text: 'yes', timestamp: 'new-provider-row' },
  ];
  const historyCollision = mergeRealtimeVoiceOverlay(currentWithHistory, withPrependedHistory, [{
    callId: 6,
    seq: 1,
    order: 1,
    role: 'user',
    text: 'yes',
    status: 'final',
  }], []);
  assert.equal(historyCollision.messages?.[0].voice, undefined,
    'history prepended during a call must stay outside voice reconciliation');
  assert.equal(historyCollision.messages?.[2].voice, true,
    'the new provider row, not an identical older row, must consume the FIFO overlay');

  const typedExclusions = addNonVoiceTranscriptMarker([], 'user', 'yes', 2);
  const sameTextTypedThenVoice = mergeRealtimeVoiceOverlay([
    { role: 'user', text: 'yes', timestamp: 'optimistic-typed', voice: false },
    { role: 'user', text: 'yes', timestamp: 'provider-voice' },
  ], new Map(), [{
    callId: 7,
    seq: 1,
    order: 1,
    role: 'user',
    text: 'yes',
    status: 'final',
  }], [], typedExclusions);
  assert.equal(sameTextTypedThenVoice.messages?.[0].voice, false,
    'a same-text optimistic typed row must be excluded from voice reconciliation');
  assert.equal(sameTextTypedThenVoice.messages?.[1].voice, true,
    'the later canonical microphone row must consume the voice overlay');

  const canonicalVoiceThenTyped = mergeRealtimeVoiceOverlay([
    { role: 'user', text: 'yes', timestamp: 'provider-voice' },
    { role: 'user', text: 'yes', timestamp: 'provider-typed' },
  ], new Map(), [{
    callId: 7,
    seq: 1,
    order: 1,
    role: 'user',
    text: 'yes',
    status: 'final',
  }], [], typedExclusions);
  assert.equal(canonicalVoiceThenTyped.messages?.[0].voice, true,
    'canonical chronology must mark the earlier microphone row');
  assert.equal(canonicalVoiceThenTyped.messages?.[1].voice, undefined,
    'canonical chronology must keep the later same-text typed row non-voice');

  const typedBeforeVoiceMarkers = addNonVoiceTranscriptMarker([], 'user', 'yes', 0.5);
  const canonicalTypedThenVoice = mergeRealtimeVoiceOverlay([
    { role: 'user', text: 'yes', timestamp: 'provider-typed' },
    { role: 'user', text: 'yes', timestamp: 'provider-voice' },
  ], new Map(), [{
    callId: 8,
    seq: 1,
    order: 1,
    role: 'user',
    text: 'yes',
    status: 'final',
  }], [], typedBeforeVoiceMarkers);
  assert.equal(canonicalTypedThenVoice.messages?.[0].voice, undefined,
    'canonical chronology must keep an earlier same-text typed row non-voice');
  assert.equal(canonicalTypedThenVoice.messages?.[1].voice, true,
    'canonical chronology must mark a later same-text microphone row');

  const failedMarker = addNonVoiceTranscriptMarker([], 'user', 'failed send', 3, 'failed-marker');
  assert.deepEqual(removeNonVoiceTranscriptMarker(failedMarker, 'failed-marker'), [],
    'a rejected typed/steer send must be able to roll back its provenance marker');

  const typedWorkMarkers = addNonVoiceTranscriptMarker([], 'user', 'typed task', 0.5);
  const voiceWork = [{
    id: 'voice-work',
    callId: 9,
    firstSeq: 1,
    firstOrder: 1,
    status: 'final' as const,
    entries: [{
      key: 'tool-1',
      seq: 1,
      order: 1,
      kind: 'tool' as const,
      tool: { name: 'read_file', input: { path: 'same.txt' } },
      sourceMethod: 'executor_event',
    }],
  }];
  const typedWorkMerge = mergeRealtimeVoiceOverlay([
    { role: 'user', text: 'typed task' },
    { role: 'assistant', text: 'typed result', toolUses: [{ name: 'read_file', input: { path: 'same.txt' } }] },
  ], new Map(), [], voiceWork, typedWorkMarkers);
  assert.equal(typedWorkMerge.messages?.[1].voice, undefined,
    'assistant work following a typed row must not inherit a same-semantic live voice tool');
  assert.equal(typedWorkMerge.remainingWorkGroups.length, 1,
    'typed work must not retire the unmatched live voice chip');

  const explicitTypedAssistant = mergeRealtimeVoiceOverlay([
    { role: 'user', text: 'voice task' },
    { role: 'user', text: 'typed task', voice: false },
    {
      role: 'assistant',
      text: 'typed result',
      voice: false,
      toolUses: [{ name: 'read_file', input: { path: 'same.txt' } }],
    },
  ], new Map(), [{
    callId: 9,
    seq: 3,
    order: 3,
    role: 'user',
    text: 'voice task',
    status: 'final',
  }], voiceWork);
  assert.equal(explicitTypedAssistant.messages?.[2].voice, false,
    'an optimistic typed assistant row must retain explicit non-voice provenance');
  assert.equal(explicitTypedAssistant.remainingWorkGroups.length, 1,
    'optimistic typed assistant work must not consume a live voice work group');

  const steeringIsolation = mergeRealtimeVoiceOverlay([
    { role: 'user', text: 'yes', steering: true },
    { role: 'assistant', text: 'steered result', toolUses: [{ name: 'read_file', input: { path: 'same.txt' } }] },
  ], new Map(), [{
    callId: 9,
    seq: 2,
    order: 2,
    role: 'user',
    text: 'yes',
    status: 'final',
  }], voiceWork);
  assert.equal(steeringIsolation.messages?.[0].voice, undefined,
    'steering metadata must be treated as explicit non-voice provenance');
  assert.equal(steeringIsolation.messages?.[1].voice, undefined);
  assert.equal(steeringIsolation.remainingTurns.length, 1);
  assert.equal(steeringIsolation.remainingWorkGroups.length, 1);

  const typedAfterStopPrevious: ChatMessage[] = [
    { role: 'user', text: 'yes', timestamp: 'optimistic', voice: false },
    {
      role: 'assistant',
      text: 'typed result',
      timestamp: 'optimistic-result',
      voice: false,
      toolUses: [{ name: 'read_file', input: { path: 'same.txt' } }],
    },
  ];
  const typedAfterStopCanonical = preserveLatestNonVoiceTurnOrigin([
    { role: 'user', text: 'yes', timestamp: 'provider-typed' },
    {
      role: 'assistant',
      text: 'typed result',
      timestamp: 'provider-result',
      toolUses: [{ name: 'read_file', input: { path: 'same.txt' } }],
    },
  ], typedAfterStopPrevious);
  assert.equal(typedAfterStopCanonical[0].voice, false,
    'canonical replacement must retain typed provenance after the call has stopped');
  assert.equal(typedAfterStopCanonical[1].voice, false,
    'the canonical assistant portion of a typed turn must retain non-voice provenance');
  const typedAfterStopMerge = mergeRealtimeVoiceOverlay(
    typedAfterStopCanonical,
    new Map(),
    [{ callId: 10, seq: 1, order: 1, role: 'user', text: 'yes', status: 'final' }],
    voiceWork,
  );
  assert.equal(typedAfterStopMerge.remainingTurns.length, 1,
    'a typed canonical row after Stop must not consume a retained same-text voice bubble');
  assert.equal(typedAfterStopMerge.remainingWorkGroups.length, 1,
    'typed canonical work after Stop must not consume a retained voice work chip');

  const unprovenBareOptimistic = preserveLatestNonVoiceTurnOrigin([
    { role: 'user', text: 'yes', timestamp: 'delayed-provider-voice' },
    { role: 'assistant', text: 'voice answer', timestamp: 'delayed-provider-answer' },
  ], [{ role: 'user', text: 'yes', timestamp: 'optimistic-typed', voice: false }]);
  assert.equal(unprovenBareOptimistic[0].voice, undefined,
    'a bare optimistic same-text row is not proof that a delayed canonical voice row is typed');
  assert.equal(unprovenBareOptimistic[1].voice, undefined,
    'an unrelated delayed voice answer must not inherit typed provenance');
  const refreshStart: ChatMessage[] = [{ role: 'user', text: 'before voice' }];
  const optimisticTypedTail: ChatMessage[] = [
    ...refreshStart,
    { role: 'user', text: 'yes', voice: false },
  ];
  assert.equal(isRealtimeTranscriptRefreshCurrent(refreshStart, optimisticTypedTail), false,
    'a voice-completion read that predates an optimistic typed tail must be discarded');

  const repeatedPrevious: ChatMessage[] = [
    { role: 'user', text: 'yes', timestamp: 'optimistic', voice: false },
    { role: 'assistant', text: 'typed answer', timestamp: 'optimistic-answer', voice: false },
  ];
  const voiceThenTypedCanonical = preserveLatestNonVoiceTurnOrigin([
    { role: 'user', text: 'yes', timestamp: 'provider-voice' },
    { role: 'assistant', text: 'voice answer', timestamp: 'provider-voice-answer' },
    { role: 'user', text: 'yes', timestamp: 'provider-typed' },
    { role: 'assistant', text: 'typed answer', timestamp: 'provider-typed-answer' },
  ], repeatedPrevious);
  assert.equal(voiceThenTypedCanonical[0].voice, undefined);
  assert.equal(voiceThenTypedCanonical[2].voice, false,
    'assistant-turn sequence must bind provenance when voice precedes same-text typed input');
  assert.equal(voiceThenTypedCanonical[3].voice, false);

  const typedThenVoiceCanonical = preserveLatestNonVoiceTurnOrigin([
    { role: 'user', text: 'yes', timestamp: 'provider-typed' },
    { role: 'assistant', text: 'typed answer', timestamp: 'provider-typed-answer' },
    { role: 'user', text: 'yes', timestamp: 'provider-voice' },
    { role: 'assistant', text: 'voice answer', timestamp: 'provider-voice-answer' },
  ], repeatedPrevious);
  assert.equal(typedThenVoiceCanonical[0].voice, false,
    'typed provenance must not jump to a later same-text spoken turn in one canonical poll');
  assert.equal(typedThenVoiceCanonical[1].voice, false);
  assert.equal(typedThenVoiceCanonical[2].voice, undefined);
  const typedThenVoiceMerge = mergeRealtimeVoiceOverlay(
    typedThenVoiceCanonical,
    new Map(),
    [{ callId: 11, seq: 1, order: 2, role: 'user', text: 'yes', status: 'final' }],
    [],
    addNonVoiceTranscriptMarker([], 'user', 'yes', 1),
  );
  assert.equal(typedThenVoiceMerge.messages?.[0].voice, false);
  assert.equal(typedThenVoiceMerge.messages?.[2].voice, true,
    'the later real voice overlay must reconcile after an earlier same-text typed turn');
}

async function verifyRealtimeRunGenerationGuard(): Promise<void> {
  let requested = true;
  let generation = 1;
  let ownsConversation = true;
  const expectedGeneration = 1;
  const currentRun = () => isRealtimeVoiceRunCurrent(
    requested,
    generation,
    expectedGeneration,
    ownsConversation,
  );
  let releaseDestroy!: () => void;
  const destroy = new Promise<void>((resolve) => { releaseDestroy = resolve; });
  const terminalEvents: string[] = [];
  const staleCatch = (async () => {
    await destroy;
    if (currentRun()) terminalEvents.push('call_stopped');
  })();
  generation = 2;
  releaseDestroy();
  await staleCatch;
  assert.deepEqual(terminalEvents, [],
    'a delayed destroy from generation A must not stop generation B overlay state');
  assert.equal(isRealtimeVoiceRunCurrent(true, 2, 2, true), true);
  requested = false;
  ownsConversation = false;
}

function verifyTerminalState(): void {
  let state = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'output_transcript.added', item: { text: 'Closing' } }),
    normalized(1, { type: 'closed', reason: 'server closed' }),
  );
  assert.equal(state.active, false);
  assert.equal(state.turns[0].status, 'final');
  state = apply(state, normalized(2, { type: 'error', error: 'late error' }));
  assert.equal(state.active, false, 'error after closed must not reactivate the overlay');
}

function verifyCrossTransportTerminalOrdering(): void {
  let rawFirst = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'output_transcript.added', item: { text: 'hello' } }),
    raw({ type: 'response.done' }),
    normalized(1, { type: 'transcript', role: 'assistant', delta: 'hello' }),
    normalized(2, { type: 'transcript_done', role: 'assistant', text: 'hello' }),
  );
  assert.deepEqual(
    rawFirst.turns.filter((turn) => turn.role === 'assistant').map((turn) => [turn.text, turn.status]),
    [['hello', 'final']],
    'raw completion before delayed normalized transcript must keep one final assistant bubble',
  );

  let normalizedFirst = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    normalized(1, { type: 'transcript', role: 'assistant', delta: 'hello' }),
    normalized(2, { type: 'transcript_done', role: 'assistant', text: 'hello' }),
    raw({ type: 'turn.done', turn: { role: 'assistant', transcript: 'hello' } }),
  );
  assert.deepEqual(
    normalizedFirst.turns.filter((turn) => turn.role === 'assistant').map((turn) => [turn.text, turn.status]),
    [['hello', 'final']],
    'normalized completion before delayed raw turn.done must keep one final assistant bubble',
  );

  const rawUserFirst = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'turn.done', turn: { role: 'user', transcript: 'yes' } }),
    normalized(1, { type: 'transcript', role: 'user', delta: 'yes' }),
    normalized(2, { type: 'transcript_done', role: 'user', text: 'yes' }),
  );
  assert.deepEqual(
    rawUserFirst.turns.filter((turn) => turn.role === 'user').map((turn) => [turn.text, turn.status]),
    [['yes', 'final']],
    'raw user terminal before normalized completion must keep one final user bubble',
  );

  const normalizedUserFirst = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    normalized(1, { type: 'transcript', role: 'user', delta: 'yes' }),
    normalized(2, { type: 'transcript_done', role: 'user', text: 'yes' }),
    raw({ type: 'turn.done', turn: { role: 'user', transcript: 'yes' } }),
  );
  assert.deepEqual(
    normalizedUserFirst.turns.filter((turn) => turn.role === 'user').map((turn) => [turn.text, turn.status]),
    [['yes', 'final']],
    'normalized user completion before delayed raw terminal must keep one final user bubble',
  );

  const noDeltaNextTurn = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    normalized(1, { type: 'transcript_done', role: 'user', text: 'first' }),
    raw({ type: 'input_audio_buffer.speech_started' }),
    raw({ type: 'turn.done', turn: { role: 'user', transcript: 'second' } }),
    normalized(2, { type: 'transcript_done', role: 'assistant', text: 'first reply' }),
    raw({ type: 'input_audio_buffer.speech_started' }),
    raw({ type: 'turn.done', turn: { role: 'assistant', transcript: 'second reply' } }),
  );
  assert.deepEqual(
    noDeltaNextTurn.turns.map((turn) => turn.text),
    ['first', 'second', 'first reply', 'second reply'],
    'a new input boundary must rotate stale terminal-adoption targets even when the next turn has no delta',
  );

  const rawTerminalOnlyFirst = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'turn.done', turn: { role: 'assistant', transcript: 'terminal only' } }),
    normalized(1, { type: 'transcript_done', role: 'assistant', text: 'terminal only' }),
  );
  assert.deepEqual(rawTerminalOnlyFirst.turns.map((turn) => turn.text), ['terminal only'],
    'raw then normalized terminal-only mirrors must reconcile without seeded deltas');

  const normalizedTerminalOnlyFirst = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    normalized(1, { type: 'transcript_done', role: 'assistant', text: 'terminal only' }),
    raw({ type: 'turn.done', turn: { role: 'assistant', transcript: 'terminal only' } }),
  );
  assert.deepEqual(normalizedTerminalOnlyFirst.turns.map((turn) => turn.text), ['terminal only'],
    'normalized then raw terminal-only mirrors must reconcile without seeded deltas');

  const twoNormalizedTerminals = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    normalized(1, { type: 'transcript_done', role: 'assistant', text: 'same' }),
    normalized(2, { type: 'transcript_done', role: 'assistant', text: 'same' }),
  );
  assert.equal(twoNormalizedTerminals.turns.length, 2,
    'distinct same-transport terminal events must not consume each other');

  const twoRawTerminals = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'turn.done', turn: { role: 'assistant', transcript: 'same' } }),
    raw({ type: 'turn.done', turn: { role: 'assistant', transcript: 'same' } }),
  );
  assert.equal(twoRawTerminals.turns.length, 2,
    'two raw terminal-only turns must remain distinct without a shared transport identity');

  const twoNormalizedUserTerminals = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    normalized(1, { type: 'transcript_done', role: 'user', text: 'first' }),
    normalized(2, { type: 'transcript_done', role: 'user', text: 'second' }),
  );
  assert.deepEqual(twoNormalizedUserTerminals.turns.map((turn) => turn.text), ['first', 'second'],
    'normalized-only user terminals with distinct seqs must remain distinct');

  const twoRawUserTerminals = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'turn.done', turn: { id: 'raw-user-1', role: 'user', transcript: 'first' } }),
    raw({ type: 'turn.done', turn: { id: 'raw-user-2', role: 'user', transcript: 'second' } }),
  );
  assert.deepEqual(twoRawUserTerminals.turns.map((turn) => turn.text), ['first', 'second'],
    'raw user terminals with distinct turn ids must remain distinct');

  const latePriorAssistantMirror = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'turn.done', turn: { role: 'assistant', transcript: 'late prior' } }),
    raw({ type: 'input_audio_buffer.speech_started' }),
    normalized(1, { type: 'transcript_done', role: 'assistant', text: 'late prior' }),
  );
  assert.equal(latePriorAssistantMirror.turns.length, 1,
    'a new user input must not discard delayed mirror evidence for the prior assistant turn');

  const repeatedUserBoundary = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'turn.done', turn: { role: 'user', transcript: 'yes' } }),
    raw({ type: 'input_audio_buffer.speech_started' }),
    normalized(1, { type: 'transcript_done', role: 'user', text: 'yes' }),
  );
  assert.equal(repeatedUserBoundary.turns.length, 2,
    'an explicit new utterance boundary must keep repeated user speech distinct');

  const repeatedUserTurnCreated = apply(emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    raw({ type: 'turn.done', turn: { role: 'user', transcript: 'yes' } }),
    raw({ type: 'turn.created', turn: { role: 'user' } }),
    normalized(1, { type: 'transcript_done', role: 'user', text: 'yes' }),
  );
  assert.equal(repeatedUserTurnCreated.turns.length, 2,
    'turn.created must rotate user terminal mirrors just like speech_started');

  const delayedChunks = Array.from({ length: 100 }, (_, index) => `[${index}]`);
  const manyRawChunks = delayedChunks.map((text) => (
    raw({ type: 'output_transcript.added', item: { text } })
  ));
  const manyNormalizedChunks = delayedChunks.map((text, index) => (
    normalized(index + 1, { type: 'transcript', role: 'assistant', delta: text })
  ));
  const delayedChunkMirror = apply(
    emptyRealtimeVoiceUiState(),
    { kind: 'call_started' },
    ...manyRawChunks,
    ...manyNormalizedChunks,
  );
  assert.equal(delayedChunkMirror.turns.length, 1);
  assert.equal(delayedChunkMirror.turns[0].text, delayedChunks.join(''),
    'cross-transport mirror evidence must survive more than the former 64-chunk window');
}

assert.equal(
  mergeRealtimeTranscriptText(' Got it, checking now.', ' Got it'),
  ' Got it, checking now.',
  'delayed mirrored chunks must be idempotent',
);
assert.equal(
  preserveRealtimeVoiceForConversationChange(
    'draft:codex:voice',
    'codex:local:project:thread-1',
    'codex:local:project:thread-1',
  ),
  true,
  'fresh-draft canonical adoption must retain the active transport in place',
);
assert.equal(
  preserveRealtimeVoiceForConversationChange(
    'draft:claude:voice',
    'claude:local:project:session-1',
    'claude:local:project:session-1',
  ),
  true,
  'fresh Claude relay adoption must retain the same WebRTC call in place',
);
assert.equal(
  realtimeVoiceOwnedByConversation('antigravity:local:project:session-1', 'antigravity:local:project:session-1', true),
  true,
  'a focus-key change caused by canonical adoption must keep the active voice owner',
);
assert.equal(
  realtimeVoiceOwnedByConversation('antigravity:local:project:session-2', 'antigravity:local:project:session-1', true),
  false,
  'real navigation must not inherit another conversation\'s voice owner',
);
assert.equal(
  preserveRealtimeVoiceForConversationChange(
    'codex:local:project:thread-a',
    'codex:local:project:thread-b',
    null,
  ),
  false,
  'navigation between existing sessions must tear down the old transport',
);
assert.equal(
  mergeRealtimeTranscriptText(' yes', ' yes'),
  ' yes yes',
  'identical real chunks must remain repeatable; the reducer handles mirrored transports FIFO',
);
let repeatedChunks = apply(emptyRealtimeVoiceUiState(),
  { kind: 'call_started' },
  raw({ type: 'output_transcript.added', item: { id: 'raw-1', type: 'output_transcript', text: ' yes' } }),
  raw({ type: 'output_transcript.added', item: { id: 'raw-2', type: 'output_transcript', text: ' yes' } }),
  normalized(1, { type: 'transcript', role: 'assistant', delta: ' yes' }),
  normalized(2, { type: 'transcript', role: 'assistant', delta: ' yes' }),
);
assert.equal(repeatedChunks.turns[0].text, ' yes yes',
  'two real repeated chunks plus two mirrored SSE chunks must render exactly twice');
const tripleRepeatedChunks = apply(emptyRealtimeVoiceUiState(),
  { kind: 'call_started' },
  raw({ type: 'output_transcript.added', item: { text: 'x' } }),
  raw({ type: 'output_transcript.added', item: { text: 'x' } }),
  raw({ type: 'output_transcript.added', item: { text: 'x' } }),
);
assert.equal(tripleRepeatedChunks.turns[0].text, 'xxx',
  'three identical chunks on one transport must remain three real chunks');
verifyMeasuredTranscriptAndBargeIn();
verifyHandoffClosesPriorAssistantWithoutRawBoundary();
const relayState = verifyRelayFilteringAndAlias();
verifyRelayAliasFifo();
verifyRelayQueueLifecycle();
verifyRelayExecutorMessageChronology();
verifyProviderReconciliation(relayState);
verifyTerminalState();
verifyCrossTransportTerminalOrdering();
await verifyRealtimeRunGenerationGuard();
console.log('Realtime chat UI reducer verification passed.');

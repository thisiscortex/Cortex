import assert from 'node:assert/strict';
import {
  LOCAL_CONCIERGE_SUPERVISOR_IDLE_POLL_MS,
  LOCAL_CONCIERGE_SUPERVISOR_RETRY_INITIAL_MS,
  LocalConciergeBusinessRealtimeSupervisor,
  LOCAL_CONCIERGE_AUDIO_ENERGY_WATCHDOG_MS,
  isBusinessCallUserTurnDone,
  isLocalConciergeCalleeSpeechAcknowledgementValid,
  isTerminalDiscoveryError,
  localConciergeSupervisorStartFailureMessage,
  localConciergeSupervisorStartFailureNotice,
  type LocalConciergeBusinessRealtimeSupervisorPort,
  type LocalConciergeSupervisorMediaClient,
  type LocalConciergeSupervisorStartHandlers,
} from '../lib/local-concierge/business-realtime-supervisor';
import type { LocalConciergeAutomaticRealtimePending } from '../lib/local-concierge/types';

const dialStartedAtMs = Date.parse('2026-08-14T04:14:10.000Z');
const pending: LocalConciergeAutomaticRealtimePending = {
  owner: { provider: 'codex', sessionId: 'supervisor-owner' },
  campaignId: 'supervisor-campaign',
  phonePlatform: 'macos',
  dialStartedAt: new Date(dialStartedAtMs).toISOString(),
  nativeConnected: true,
};
const windowsPending: LocalConciergeAutomaticRealtimePending = {
  ...pending,
  campaignId: 'supervisor-windows-audio-campaign',
  phonePlatform: 'windows',
};

async function settle(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

function codedError(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

function client(log: string[], onOpening: () => void = () => {}): LocalConciergeSupervisorMediaClient {
  return {
    setInputMuted(value) { log.push(`input:${value}`); },
    setOutputMuted(value) { log.push(`output:${value}`); },
    async requestBusinessCallOpening() { onOpening(); },
    async destroy() { log.push('destroy'); },
  };
}

assert.equal(isTerminalDiscoveryError(codedError('local_concierge_inbound_not_enabled')), true,
  'a disabled inbound assistant must open the renderer polling circuit');
assert.equal(isTerminalDiscoveryError(codedError('local_concierge_inbound_unavailable')), false,
  'a temporarily unavailable inbound host must remain retryable');

assert.equal(
  localConciergeSupervisorStartFailureMessage({
    code: 'call_media_route_unavailable',
    phase: 'devices',
    message: 'must not be reflected',
  }),
  'Cortex could not resolve the sealed call-audio devices.',
);
assert.equal(
  localConciergeSupervisorStartFailureMessage({
    code: 'call_media_route_unavailable',
    phase: 'private-device-label',
  }),
  'Cortex could not start the isolated AI call-audio route.',
);
assert.deepEqual(
  localConciergeSupervisorStartFailureNotice(
    new Error('business_call_microphone_permission_required'),
    'windows',
  ),
  { kind: 'permission_required', phonePlatform: 'windows' },
  'a denied Windows microphone permission must create a user-visible recovery notice',
);
assert.deepEqual(
  localConciergeSupervisorStartFailureNotice(new Error('business_call_windows_audio_not_ready'), 'windows'),
  { kind: 'permission_required', phonePlatform: 'windows' },
  'an unavailable Windows call-audio permission/setup must create a user-visible recovery notice',
);
assert.equal(
  localConciergeSupervisorStartFailureNotice(
    new Error('business_call_microphone_permission_required'),
    'macos',
  ),
  null,
  'macOS must retain the origin/main non-visual permission failure behavior',
);
assert.equal(
  localConciergeSupervisorStartFailureNotice(new Error('unrelated_failure'), 'windows'),
  null,
  'unrelated call failures must not open a permission popup',
);
assert.equal(
  isLocalConciergeCalleeSpeechAcknowledgementValid(pending, 'active_muted'),
  true,
  'macOS must retain its origin/main active-muted acknowledgement contract',
);
assert.equal(
  isLocalConciergeCalleeSpeechAcknowledgementValid(pending, 'active'),
  false,
  'macOS must not adopt the Windows active-state acknowledgement exception',
);
assert.equal(
  isLocalConciergeCalleeSpeechAcknowledgementValid(windowsPending, 'active'),
  true,
  'Windows must accept the active state produced by its media diagnostics',
);

assert.equal(
  isBusinessCallUserTurnDone(JSON.stringify({
    type: 'turn.done',
    turn: { role: 'user' },
  })),
  true,
  'the V3 data-channel user-turn edge must use only its generic type and role',
);
assert.equal(isBusinessCallUserTurnDone(JSON.stringify({ type: 'turn.done', turn: { role: 'assistant' } })), false);
assert.equal(isBusinessCallUserTurnDone(JSON.stringify({ type: 'turn.created', turn: { role: 'user' } })), false);
assert.equal(isBusinessCallUserTurnDone('{'), false);

{
  let calls = 0;
  const timers: Array<{ callback: () => void; delayMs: number }> = [];
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() {
      calls += 1;
      throw codedError('local_concierge_renderer_forbidden');
    },
    async start() { return client([]); },
    async calleeSpeechObserved() {},
    async failAndHangup() { return { status: 'failed' as const }; },
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    setTimer(callback, delayMs) {
      const timer = { callback, delayMs };
      timers.push(timer);
      return timer;
    },
    clearTimer() {},
  });
  supervisor.start();
  await settle();
  assert.equal(calls, 1, 'a renderer 403 must be attempted once');
  assert.equal(timers.length, 0, 'terminal renderer errors must open the polling circuit');
}

{
  let calls = 0;
  const timers: Array<{ callback: () => void; delayMs: number }> = [];
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() {
      calls += 1;
      if (calls < 3) throw new Error('temporary pending-feed outage');
      return [];
    },
    async start() { return client([]); },
    async calleeSpeechObserved() {},
    async failAndHangup() { return { status: 'failed' as const }; },
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    setTimer(callback, delayMs) {
      const timer = { callback, delayMs };
      timers.push(timer);
      return timer;
    },
    clearTimer() {},
  });
  supervisor.start();
  await settle();
  assert.equal(timers[0]?.delayMs, LOCAL_CONCIERGE_SUPERVISOR_RETRY_INITIAL_MS,
    'the first recoverable error must use bounded backoff');
  timers[0]!.callback();
  await settle();
  assert.equal(timers[1]?.delayMs, LOCAL_CONCIERGE_SUPERVISOR_RETRY_INITIAL_MS * 2,
    'repeated recoverable errors must back off exponentially');
  timers[1]!.callback();
  await settle();
  assert.equal(calls, 3);
  // The feed returns no pending campaign, so recovery lands on the idle
  // discovery cadence rather than the active-call handoff cadence. What matters
  // here is that success leaves the backoff ramp entirely.
  assert.equal(timers[2]?.delayMs, LOCAL_CONCIERGE_SUPERVISOR_IDLE_POLL_MS,
    'a successful feed response must reset out of backoff');
  supervisor.stopPolling();
}

{
  const log: string[] = [];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  const mediaStates: string[] = [];
  const timers: Array<{ callback: () => void; delayMs: number; cleared: boolean }> = [];
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [{ ...pending, campaignId: 'supervisor-macos-completion-campaign' }]; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log);
    },
    async reportMediaState(_pending, state) { mediaStates.push(state); },
    async calleeSpeechObserved() {},
    async failAndHangup() { return { status: 'failed' as const }; },
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer(callback, delayMs) {
      const timer = { callback, delayMs, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(value) {
      (value as { cleared: boolean }).cleared = true;
    },
  });
  await supervisor.pollOnce();
  await settle();
  const activeHandlers = handlers as LocalConciergeSupervisorStartHandlers | null;
  assert.ok(activeHandlers);
  assert.deepEqual(log, ['input:false', 'output:false'], 'macOS releases the sink on native connection');
  assert.equal(
    timers.some((timer) => timer.delayMs === LOCAL_CONCIERGE_AUDIO_ENERGY_WATCHDOG_MS),
    false,
    'macOS must not arm the Windows output-energy watchdog',
  );
  assert.deepEqual(mediaStates, [], 'macOS must not publish Windows media-state diagnostics');
  activeHandlers.completed();
  await settle();
}

{
  const log: string[] = [];
  const openings: string[] = [];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  let failures = 0;
  const mediaStates: string[] = [];
  const timers: Array<{ callback: () => void; delayMs: number; cleared: boolean }> = [];
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [windowsPending]; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log, () => openings.push('opening'));
    },
    async reportMediaState(_pending, state) { mediaStates.push(state); },
    async calleeSpeechObserved() {},
    async failAndHangup() { failures += 1; log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer(callback, delayMs) {
      const timer = { callback, delayMs, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(value) {
      (value as { cleared: boolean }).cleared = true;
    },
  });
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(log, ['input:false', 'output:false']);
  assert.deepEqual(openings, ['opening'], 'Windows must retain the current connected-opening request');
  const audioTimer = timers.find((timer) => timer.delayMs === LOCAL_CONCIERGE_AUDIO_ENERGY_WATCHDOG_MS);
  assert.ok(audioTimer, 'every supported phone route must get a separate output-energy watchdog');
  audioTimer!.callback();
  await settle();
  assert.equal(failures, 1);
  assert.match(
    supervisor.presentation(windowsPending.owner, windowsPending.campaignId)?.message ?? '',
    /^media-leg-timeout: Cortex did not detect AI voice energy reaching the active phone call/,
  );
  assert.deepEqual(mediaStates, ['media_connected', 'audio_active']);
  assert.deepEqual(log.slice(-4), ['input:true', 'output:true', 'destroy', 'fail-and-hangup']);
}

{
  const log: string[] = [];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  let failures = 0;
  const mediaStates: string[] = [];
  const timers: Array<{ callback: () => void; delayMs: number; cleared: boolean }> = [];
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [windowsPending]; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log);
    },
    async reportMediaState(_pending, state) { mediaStates.push(state); },
    async calleeSpeechObserved() {},
    async failAndHangup() { failures += 1; return { status: 'failed' as const }; },
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer(callback, delayMs) {
      const timer = { callback, delayMs, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(value) {
      (value as { cleared: boolean }).cleared = true;
    },
  });
  await supervisor.pollOnce();
  await settle();
  const activeHandlers = handlers as LocalConciergeSupervisorStartHandlers | null;
  assert.ok(activeHandlers);
  const audioTimer = timers.find((timer) => timer.delayMs === LOCAL_CONCIERGE_AUDIO_ENERGY_WATCHDOG_MS);
  assert.ok(audioTimer);
  activeHandlers.outputAudioEnergyObserved();
  assert.equal(audioTimer!.cleared, true, 'measured output energy must clear the output-energy watchdog');
  activeHandlers.completed();
  await settle();
  assert.equal(failures, 0, 'capture-side silence alone must not trigger the output-leg timeout');
  assert.deepEqual(
    mediaStates,
    ['media_connected', 'audio_active', 'output_energy'],
    'Windows must retain the current media-state diagnostic sequence',
  );
  assert.equal(supervisor.presentation(windowsPending.owner, windowsPending.campaignId)?.phase, 'completed');
}

{
  const log: string[] = [];
  const mediaStates: string[] = [];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  let callAudioState: 'active_muted' | 'active' = 'active_muted';
  let acknowledgements = 0;
  let failures = 0;
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [windowsPending]; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log);
    },
    async reportMediaState(_pending, state) {
      mediaStates.push(state);
      if (state === 'audio_active' || state === 'output_energy') callAudioState = 'active';
    },
    async calleeSpeechObserved(observedPending) {
      acknowledgements += 1;
      if (!isLocalConciergeCalleeSpeechAcknowledgementValid(observedPending, callAudioState)) {
        throw new Error('business_call_callee_speech_acknowledgement_unavailable');
      }
    },
    async failAndHangup() {
      failures += 1;
      log.push('fail-and-hangup');
      return { status: 'failed' as const };
    },
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  const activeHandlers = handlers as LocalConciergeSupervisorStartHandlers | null;
  assert.ok(activeHandlers);
  activeHandlers.outputAudioEnergyObserved();
  await settle();
  assert.equal(callAudioState, 'active', 'Windows output energy must reproduce the host phase race');
  await activeHandlers.firstCalleeSpeech();
  await settle();
  assert.equal(acknowledgements, 1);
  assert.equal(failures, 0, 'a valid Windows active acknowledgement must not trigger fail-and-hangup');
  assert.ok(!log.includes('destroy'), 'the Windows realtime client must remain attached after acknowledgement');
  assert.deepEqual(mediaStates, ['media_connected', 'audio_active', 'output_energy']);
  assert.equal(supervisor.presentation(windowsPending.owner, windowsPending.campaignId)?.phase, 'active');
}

{
  const log: string[] = [];
  const openings: string[] = [];
  let starts = 0;
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [pending]; },
    async start(_pending, nextHandlers) {
      starts += 1;
      handlers = nextHandlers;
      // Reproduce the real peer ordering: connected may fire before the async
      // factory has returned its client to the supervisor.
      nextHandlers.connected();
      return client(log, () => openings.push('opening'));
    },
    async calleeSpeechObserved() { log.push('callee-speech-observed'); },
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() { log.push('complete-and-hangup'); },
    async stopForTakeover() { log.push('stop-for-takeover'); },
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    setTimer: () => 1,
    clearTimer: () => {},
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
  });
  await supervisor.pollOnce();
  await settle();
  assert.equal(starts, 1);
  assert.deepEqual(log, ['input:false', 'output:false'], 'macOS releases the sink on native connection');
  assert.deepEqual(openings, ['opening'], 'macOS greets on connection without waiting for callee speech');
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'listen_only');
  const activeHandlers = handlers as LocalConciergeSupervisorStartHandlers | null;
  assert.ok(activeHandlers);
  await activeHandlers.firstCalleeSpeech();
  assert.deepEqual(
    log,
    ['input:false', 'output:false', 'callee-speech-observed'],
    'the macOS first-callee acknowledgement only records the speech edge',
  );
  assert.deepEqual(
    openings,
    ['opening'],
    'callee speech must not request a second opening',
  );
  await activeHandlers.firstCalleeSpeech();
  await settle();
  assert.deepEqual(openings, ['opening'], 'repeated callee speech must not request a second opening');
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'active');
  await supervisor.pollOnce();
  await settle();
  assert.equal(starts, 1, 'the one-use start must be claimed exactly once even while the feed still reports it');
  assert.ok(handlers);

  assert.equal(await supervisor.requestTakeover(pending.owner, pending.campaignId), true);
  assert.deepEqual(log.slice(-4), ['input:true', 'output:true', 'destroy', 'stop-for-takeover']);
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'taken_over');
}

{
  const log: string[] = [];
  const preanswerPending: LocalConciergeAutomaticRealtimePending = {
    ...pending,
    campaignId: 'supervisor-preanswer-campaign',
    nativeConnected: false,
  };
  let feed: LocalConciergeAutomaticRealtimePending[] = [preanswerPending];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  let acknowledgements = 0;
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return feed; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log);
    },
    async calleeSpeechObserved() { acknowledgements += 1; log.push('callee-speech-observed'); },
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() { log.push('complete-and-hangup'); },
    async stopForTakeover() { log.push('stop-for-takeover'); },
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  const activeHandlers = handlers as LocalConciergeSupervisorStartHandlers | null;
  assert.ok(activeHandlers);
  assert.deepEqual(
    log,
    ['input:true', 'output:true'],
    'prewarmed WebRTC must keep both physical tracks muted before Phone connection proof',
  );
  // The normalized and raw paths both reach this same callback. Neither may
  // turn a pre-answer progress/ringback classification into a host ack.
  await activeHandlers.firstCalleeSpeech();
  await activeHandlers.firstCalleeSpeech();
  assert.equal(acknowledgements, 0);
  assert.deepEqual(log, ['input:true', 'output:true']);
  assert.equal(supervisor.presentation(preanswerPending.owner, preanswerPending.campaignId)?.phase, 'starting');

  feed = [{ ...preanswerPending, nativeConnected: true }];
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(
    log,
    ['input:true', 'output:true', 'input:false', 'output:false'],
    'macOS may open both directions only after exact native connection proof',
  );
  assert.equal(supervisor.presentation(preanswerPending.owner, preanswerPending.campaignId)?.phase, 'listen_only');
  await activeHandlers.firstCalleeSpeech();
  assert.equal(acknowledgements, 1);
  assert.deepEqual(log, [
    'input:true', 'output:true', 'input:false', 'output:false',
    'callee-speech-observed',
  ]);
}

{
  const log: string[] = [];
  const lateClientPending: LocalConciergeAutomaticRealtimePending = {
    ...pending,
    campaignId: 'supervisor-late-client-campaign',
  };
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [lateClientPending]; },
    async start(_pending, handlers) {
      handlers.connected();
      // The V3 callback can arrive after peer connection but before the async
      // factory returns its media client. Its acknowledgement must be applied
      // to the late client instead of leaving output muted indefinitely.
      await handlers.firstCalleeSpeech();
      return client(log);
    },
    async calleeSpeechObserved() { log.push('callee-speech-observed'); },
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() { log.push('complete-and-hangup'); },
    async stopForTakeover() { log.push('stop-for-takeover'); },
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(
    log,
    ['callee-speech-observed', 'input:false', 'output:false'],
    'a late media client must inherit the already acknowledged active state',
  );
  assert.equal(supervisor.presentation(lateClientPending.owner, lateClientPending.campaignId)?.phase, 'active');
}

{
  const log: string[] = [];
  const timers: Array<{ callback: () => void; cleared: boolean }> = [];
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [pending]; },
    async start() { return client(log); },
    async calleeSpeechObserved() { log.push('callee-speech-observed'); },
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() { log.push('complete-and-hangup'); },
    async stopForTakeover() { log.push('stop-for-takeover'); },
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer(callback) {
      const timer = { callback, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(value) {
      (value as { cleared: boolean }).cleared = true;
    },
  });
  await supervisor.pollOnce();
  await settle();
  assert.equal(timers.length, 1, 'a connected campaign gets one bounded media-start watchdog');
  timers[0]!.callback();
  await settle();
  assert.deepEqual(
    log.slice(-4),
    ['input:true', 'output:true', 'destroy', 'fail-and-hangup'],
    'watchdog cleanup must mute and destroy local WebRTC before exact host failure/hangup',
  );
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'failed');
}

{
  const log: string[] = [];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [pending]; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log);
    },
    async calleeSpeechObserved() { log.push('callee-speech-observed'); },
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() { log.push('complete-and-hangup'); },
    async stopForTakeover() { log.push('stop-for-takeover'); },
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  assert.ok(handlers);
  const activeHandlers = handlers as LocalConciergeSupervisorStartHandlers | null;
  assert.ok(activeHandlers);
  await activeHandlers.firstCalleeSpeech();
  activeHandlers.completed();
  await settle();
  assert.deepEqual(log.slice(-3), ['input:true', 'output:true', 'destroy']);
  assert.ok(!log.includes('complete-and-hangup'), 'the renderer completion edge may only tear down local media');
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'completed');
}

{
  const log: string[] = [];
  let starts = 0;
  let failures = 0;
  let acknowledgements = 0;
  const timers: Array<{ callback: () => void; delayMs: number; cleared: boolean }> = [];
  const delayedDial = { ...pending, dialStartedAt: new Date(dialStartedAtMs - 5_000).toISOString() };
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [delayedDial]; },
    async start(_pending, handlers) {
      starts += 1;
      handlers.connected();
      return client(log);
    },
    async calleeSpeechObserved() { acknowledgements += 1; },
    async failAndHangup() { failures += 1; return { status: 'failed' as const }; },
    async completeAndHangup() {},
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs,
    watchdogMs: 1_000,
    setTimer(callback, delayMs) {
      const timer = { callback, delayMs, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(value) {
      (value as { cleared: boolean }).cleared = true;
    },
  });
  await supervisor.pollOnce();
  await settle();
  assert.equal(starts, 1, 'Phone dial delay must not consume the renderer media-start window');
  assert.equal(failures, 0);
  assert.deepEqual(log, ['input:false', 'output:false']);
  assert.equal(timers.length, 1, 'macOS keeps only the startup watchdog');
  assert.equal(timers[0]!.delayMs, 1_000, 'renderer start receives the full watchdog duration');
  assert.equal(timers[0]!.cleared, true, 'successful peer connection clears the renderer-start watchdog');
  assert.equal(acknowledgements, 0, 'the opening must never acknowledge or persist callee speech');
  assert.equal(supervisor.presentation(delayedDial.owner, delayedDial.campaignId)?.phase, 'listen_only');
}

{
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [windowsPending]; },
    async start() {
      throw Object.assign(new Error('private details'), {
        code: 'call_media_route_unavailable',
        phase: 'capture',
      });
    },
    async calleeSpeechObserved() {},
    async failAndHangup() { return { status: 'recovery_required' as const }; },
    async completeAndHangup() {},
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(supervisor.presentation(windowsPending.owner, windowsPending.campaignId), {
    owner: windowsPending.owner,
    campaignId: windowsPending.campaignId,
    phase: 'failed',
    message: 'Cortex could not open the sealed call-capture input.',
    notice: { kind: 'permission_required', phonePlatform: 'windows' },
  });
}

{
  const log: string[] = [];
  let feed: LocalConciergeAutomaticRealtimePending[] = [pending];
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return feed; },
    async start(_pending, handlers) {
      handlers.connected();
      return client(log);
    },
    async calleeSpeechObserved() {},
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() { log.push('complete-and-hangup'); },
    async stopForTakeover() { log.push('stop-for-takeover'); },
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(log, ['input:false', 'output:false']);
  feed = [];
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(
    log,
    ['input:false', 'output:false', 'input:true', 'output:true', 'destroy', 'stop-for-takeover'],
    'a successful pending-feed omission must hard-mute, destroy, and stop the exact host route',
  );
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'failed');
}

{
  const log: string[] = [];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [pending]; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log);
    },
    async calleeSpeechObserved() { throw new Error('proof rejected'); },
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() {},
    async stopForTakeover() {},
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  const activeHandlers = handlers as LocalConciergeSupervisorStartHandlers | null;
  assert.ok(activeHandlers);
  await assert.rejects(() => activeHandlers.firstCalleeSpeech());
  assert.deepEqual(log.slice(-4), ['input:true', 'output:true', 'destroy', 'fail-and-hangup']);
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'failed');
}

{
  // The agent result event makes this renderer tear down local media only. The
  // server-held result-tool callback owns the verified Phone hangup, so there
  // is no transcript matcher, quiet-call timer, or renderer hangup authority.
  const log: string[] = [];
  let handlers: LocalConciergeSupervisorStartHandlers | null = null;
  const port: LocalConciergeBusinessRealtimeSupervisorPort = {
    async listPending() { return [pending]; },
    async start(_pending, nextHandlers) {
      handlers = nextHandlers;
      nextHandlers.connected();
      return client(log);
    },
    async calleeSpeechObserved() { log.push('callee-speech-observed'); },
    async failAndHangup() { log.push('fail-and-hangup'); return { status: 'failed' as const }; },
    async completeAndHangup() { log.push('complete-and-hangup'); },
    async stopForTakeover() { log.push('stop-for-takeover'); },
  };
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor(port, {
    now: () => dialStartedAtMs + 10,
    watchdogMs: 1_000,
    goodbyeTailMs: 0,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  await supervisor.pollOnce();
  await settle();
  const active = handlers as unknown as LocalConciergeSupervisorStartHandlers;
  await active.firstCalleeSpeech();
  await settle();
  assert.ok(!log.includes('complete-and-hangup'), 'opening the call never creates a host-defined completion');
  active.completed();
  await settle();
  assert.deepEqual(log.slice(-3), ['input:true', 'output:true', 'destroy'],
    'the voice agent completion event only triggers renderer-local teardown');
  assert.ok(!log.includes('complete-and-hangup'), 'the renderer cannot trigger normal Phone hangup');
  assert.equal(supervisor.presentation(pending.owner, pending.campaignId)?.phase, 'completed');
}

{
  // While the answer is only assumed (still possibly ringing) nothing is said.
  const log: string[] = [];
  const openings: string[] = [];
  let feed: LocalConciergeAutomaticRealtimePending[] = [{ ...pending, answerAssumed: true }];
  const supervisor = new LocalConciergeBusinessRealtimeSupervisor({
    async listPending() { return feed; },
    async start(_pending, handlers) { handlers.connected(); return client(log, () => openings.push('opening')); },
    async calleeSpeechObserved() {},
    async failAndHangup() { return { status: 'failed' as const }; },
    async completeAndHangup() {},
    async stopForTakeover() {},
  }, { now: () => dialStartedAtMs + 10, watchdogMs: 1_000, setTimer: () => 1, clearTimer: () => {} });
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(log, ['input:false', 'output:true']);
  assert.deepEqual(openings, [], 'an assumed answer must not be greeted');
  feed = [pending];
  await supervisor.pollOnce();
  await settle();
  assert.deepEqual(openings, ['opening'], 'the observed connection greets once');
}

console.log('PASS: Concierge media preserves the macOS greet-on-connect gate and the Windows connected-opening diagnostics.');

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  LocalConciergeCallControllerError,
  createLocalConciergeCallController,
} = require('./local-concierge-main');

const scope = Object.freeze({
  operationId: 'operation-12345678',
  campaignId: 'campaign-12345678',
  attemptId: 'attempt-12345678',
  candidateId: 'candidate-12345678',
});
const anotherScope = Object.freeze({
  operationId: 'operation-87654321',
  campaignId: 'campaign-87654321',
  attemptId: 'attempt-87654321',
  candidateId: 'candidate-87654321',
});
const capability = 'opaque_capability_1234567890';

function request(overrides = {}) {
  return { ...scope, dialCapability: capability, ...overrides };
}

function assistedReadiness(currentCall = 'idle') {
  return {
    supportLevel: 'assisted',
    dialMode: 'assisted',
    currentCall,
    selfTestAgeMs: null,
    rows: [
      { key: 'supported_os', status: 'pass' },
      { key: 'adapter_contract', status: 'pass' },
      { key: 'call_app', status: 'pass' },
      { key: 'call_app_onboarding', status: 'pass' },
      { key: 'phone_reachability', status: 'pass' },
      { key: 'connectivity', status: 'pass' },
      currentCall === 'idle'
        ? { key: 'current_call', status: 'pass' }
        : currentCall === 'busy'
          ? { key: 'current_call', status: 'fail', blocker: { code: 'current_call_busy', action: 'end_existing_call' } }
          : { key: 'current_call', status: 'unknown' },
    ],
  };
}

function manualHandoffReadiness() {
  return {
    supportLevel: 'assisted',
    // The adapter deliberately does not advertise ordinary dialing.  Manual
    // handoff remains available because it has its own app-presence proof.
    dialMode: 'disabled',
    // These failures deliberately make dialing unavailable while preserving
    // app-presence-only readiness for a manual external handoff.
    currentCall: 'busy',
    selfTestAgeMs: null,
    rows: [
      { key: 'supported_os', status: 'pass' },
      { key: 'adapter_contract', status: 'pass' },
      { key: 'call_app', status: 'pass' },
      { key: 'call_app_onboarding', status: 'fail' },
      { key: 'phone_reachability', status: 'fail' },
      { key: 'connectivity', status: 'unknown' },
      { key: 'current_call', status: 'fail', blocker: { code: 'current_call_busy', action: 'end_existing_call' } },
    ],
  };
}

function automatedWindowsReadiness() {
  return {
    supportLevel: 'automated',
    dialMode: 'automated',
    currentCall: 'idle',
    selfTestAgeMs: 0,
    compatibility: { platform: 'win32', osBuild: 'windows-uia-v1', appBuild: 'phone-link-uia-v8' },
    rows: [
      ...assistedReadiness().rows,
      { key: 'accessibility', status: 'not_applicable' },
      { key: 'automation', status: 'pass' },
      { key: 'microphone', status: 'pass' },
      { key: 'output', status: 'pass' },
      { key: 'capture', status: 'pass' },
      { key: 'audio_route', status: 'pass' },
      { key: 'self_test', status: 'pass' },
      { key: 'compatibility', status: 'pass' },
    ],
  };
}

function createFakeAdapter({ dial, answer, watchInbound, releaseInbound, handoff, hangup, probe = async () => assistedReadiness(), selfTest } = {}) {
  return {
    id: 'fake-local-concierge-adapter-v1',
    protocolVersion: 1,
    probe,
    ...(selfTest ? { selfTest } : {}),
    dial: dial || (async ({ report }) => report({ state: 'awaiting_user_dial', evidenceKind: 'user_dial_required' })),
    ...(answer ? { answer } : {}),
    ...(watchInbound ? { watchInbound } : {}),
    ...(releaseInbound ? { releaseInbound } : {}),
    ...(handoff ? { handoff } : {}),
    hangup: hangup || (async ({ report }) => report({ state: 'ended', evidenceKind: 'idle_observed' })),
  };
}

test('inbound watch stays read-only and answer is not blocked by missing readiness', async () => {
  const commands = [];
  const controller = createLocalConciergeCallController({
    platform: 'win32',
    compatibilityPolicy: () => true,
    adapter: createFakeAdapter({
      probe: async () => automatedWindowsReadiness(),
      watchInbound: async () => ({ state: 'ringing' }),
      answer: async (command) => {
        commands.push(command);
        command.report({ state: 'connected', evidenceKind: 'connected_observed' });
      },
    }),
  });

  assert.deepEqual(await controller.watchInbound(), { state: 'ringing' });
  assert.equal(controller.status().state, 'idle', 'watch must not consume the native operation slot');
  const answered = await controller.answer(anotherScope);
  assert.equal(answered.state, 'connected');
  assert.equal(answered.active, true);
  assert.equal(commands.length, 1);
  assert.deepEqual(Object.keys(commands[0]).sort(), ['action', 'operation', 'protocolVersion', 'report']);
  assert.equal(commands[0].action, 'inbound_answer');
  assert.equal(commands[0].operation.candidateId, anotherScope.candidateId);
});

test('operator-confirmed inbound release restores only the retained route and never sends a Phone hangup', async () => {
  const commands = [];
  let hangupCount = 0;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      answer: async ({ report }) => report({ state: 'connected', evidenceKind: 'connected_observed' }),
      releaseInbound: async (command) => {
        commands.push(command);
        return { state: 'ended', evidenceKind: 'operator_confirmed_end' };
      },
      hangup: async () => { hangupCount += 1; return { state: 'ended', evidenceKind: 'idle_observed' }; },
    }),
  });

  assert.equal((await controller.answer(scope)).state, 'connected');
  const released = await controller.releaseInbound(scope);
  assert.equal(released.state, 'ended');
  assert.equal(released.active, false);
  assert.equal(hangupCount, 0);
  assert.equal(commands.length, 1);
  assert.deepEqual(Object.keys(commands[0]).sort(), ['action', 'operation', 'protocolVersion', 'report']);
  assert.equal(commands[0].action, 'inbound_caller_end_confirmed');
  assert.deepEqual(commands[0].operation, scope);
});

test('one active operation, idempotent same dial, strict target boundary, and monotonic events', async () => {
  const observedCommands = [];
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      dial: async (command) => {
        observedCommands.push(command);
        command.report({ state: 'awaiting_user_dial', evidenceKind: 'user_dial_required' });
      },
    }),
  });
  const events = [];
  controller.subscribe((event) => events.push(event));

  assert.equal((await controller.dial(request())).state, 'awaiting_user_dial');
  assert.equal((await controller.dial(request())).state, 'awaiting_user_dial');
  assert.equal(observedCommands.length, 1);
  assert.deepEqual(Object.keys(observedCommands[0]).sort(), ['dialCapability', 'operation', 'protocolVersion', 'report']);
  assert.deepEqual(observedCommands[0].operation, scope);
  assert.equal(JSON.stringify(observedCommands[0]).includes('+849'), false);

  await assert.rejects(
    controller.dial({ ...anotherScope, dialCapability: capability }),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_busy',
  );
  await assert.rejects(
    controller.dial(request({ dialCapability: 'other_capability_1234567890' })),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_conflict',
  );
  assert.deepEqual(events.map((event) => [event.sequence, event.state]), [[1, 'preparing'], [2, 'awaiting_user_dial']]);
  assert.ok(events.every((event) => !('dialCapability' in event) && !('phoneNumber' in event)));
  assert.ok(events.every((event, index) => index === 0 || event.monotonicMs > events[index - 1].monotonicMs));

  assert.equal((await controller.hangup({ ...scope, reason: 'user_stop' })).state, 'ended');
  assert.equal((await controller.hangup({ ...scope, reason: 'cleanup' })).state, 'ended');
  assert.deepEqual(events.map((event) => [event.sequence, event.state]), [[1, 'preparing'], [2, 'awaiting_user_dial'], [3, 'ending'], [4, 'ended']]);
});

test('readiness blocks before native dial and then releases the process-wide lock safely', async () => {
  let dialCount = 0;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      probe: async () => assistedReadiness('busy'),
      dial: async () => { dialCount += 1; },
    }),
  });
  const result = await controller.dial(request());
  assert.equal(result.state, 'blocked');
  assert.equal(result.active, false);
  assert.equal(result.blocksNewCalls, false);
  assert.equal(result.blocker.code, 'current_call_busy');
  assert.equal(dialCount, 0);
  assert.equal(controller.status().state, 'idle');
});

test('Windows automated readiness accepts its explicitly not-applicable accessibility row', async () => {
  const rawReadiness = automatedWindowsReadiness();
  assert.equal(rawReadiness.rows.length, 15);
  const controller = createLocalConciergeCallController({
    platform: 'win32',
    adapter: createFakeAdapter({ probe: async () => rawReadiness }),
    compatibilityPolicy: () => true,
  });
  const readiness = await controller.readiness();
  assert.equal(readiness.currentCall, 'idle');
  assert.equal(readiness.compatibilityAllowlisted, true);
  assert.equal(readiness.readyForAutomated, true);
  assert.equal(readiness.readyForDial, true);
  await controller.dispose();
});

test('one fresh readiness proof is consumed by the next dial and never reused or kept past expiry', async () => {
  let monotonic = 100;
  let probeCount = 0;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    monotonicNow: () => monotonic,
    adapter: createFakeAdapter({
      probe: async () => { probeCount += 1; return assistedReadiness(); },
    }),
  });

  await controller.readiness();
  assert.equal(probeCount, 1);
  assert.equal((await controller.dial(request())).state, 'awaiting_user_dial');
  assert.equal(probeCount, 1, 'dial must consume the immediately preceding physical proof');
  await controller.hangup({ ...scope, reason: 'cleanup' });

  assert.equal((await controller.dial({ ...anotherScope, dialCapability: capability })).state, 'awaiting_user_dial');
  assert.equal(probeCount, 2, 'the consumed proof must not authorize another operation');
  await controller.hangup({ ...anotherScope, reason: 'cleanup' });

  const expiring = createLocalConciergeCallController({
    platform: 'darwin',
    monotonicNow: () => monotonic,
    adapter: createFakeAdapter({
      probe: async () => { probeCount += 1; return assistedReadiness(); },
    }),
  });
  await expiring.readiness();
  monotonic += 20_001;
  await expiring.dial(request());
  assert.equal(probeCount, 4, 'an expired proof must be replaced by a fresh physical probe');
  await expiring.hangup({ ...scope, reason: 'cleanup' });
});

test('manual external handoff uses only app-presence readiness, reports no call lifecycle, and releases its native operation', async () => {
  const commands = [];
  let dialCalls = 0;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      probe: async () => manualHandoffReadiness(),
      dial: async () => { dialCalls += 1; },
      handoff: async (command) => {
        commands.push(command);
        command.report({ state: 'handoff_dispatched', evidenceKind: 'external_handoff_requested' });
      },
    }),
  });
  const events = [];
  controller.subscribe((event) => events.push(event));

  const result = await controller.handoff(request());
  assert.equal(result.state, 'handoff_dispatched');
  assert.equal(result.active, false);
  assert.equal(result.blocksNewCalls, false);
  assert.equal(dialCalls, 0, 'a reviewed handoff adapter must be preferred over dial');
  assert.equal(commands.length, 1);
  assert.deepEqual(Object.keys(commands[0]).sort(), ['action', 'dialCapability', 'operation', 'protocolVersion', 'report']);
  assert.equal(commands[0].action, 'manual_external_handoff');
  assert.deepEqual(commands[0].operation, scope);
  assert.equal(JSON.stringify(commands[0]).includes('+849'), false);
  assert.deepEqual(events.map((event) => [event.sequence, event.state, event.evidenceKind]), [
    [1, 'preparing', 'controller_started'],
    [2, 'handoff_dispatched', 'external_handoff_requested'],
  ]);
  assert.equal(events.some((event) => ['awaiting_user_dial', 'dialing', 'ringing', 'connected'].includes(event.state)), false);
  assert.equal(controller.status().state, 'idle', 'the controller must not claim ownership after an external handoff');
  assert.equal((await controller.handoff(request())).state, 'handoff_dispatched', 'the same handoff is idempotent');
  await assert.rejects(
    controller.dial(request()),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_conflict',
    'an operation id cannot be reused to turn a handoff into a dial',
  );
  assert.equal((await controller.handoff({ ...anotherScope, dialCapability: capability })).state, 'handoff_dispatched');
  assert.equal(commands.length, 2, 'a completed handoff releases the native operation for a later explicit request');
});

test('manual handoff falls back to adapter.dial only with the fixed handoff action, and rejects any false dial observation', async () => {
  const commands = [];
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      probe: async () => manualHandoffReadiness(),
      dial: async (command) => {
        commands.push(command);
        return { state: 'handoff_dispatched', evidenceKind: 'external_handoff_requested' };
      },
    }),
  });
  assert.equal((await controller.handoff(request())).state, 'handoff_dispatched');
  assert.equal(commands.length, 1);
  assert.equal(commands[0].action, 'manual_external_handoff');

  const falseDialEvents = [];
  const falseDialController = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      probe: async () => manualHandoffReadiness(),
      dial: async () => ({ state: 'dialing', evidenceKind: 'dial_requested' }),
      hangup: async ({ report }) => report({ state: 'ended', evidenceKind: 'idle_observed' }),
    }),
  });
  falseDialController.subscribe((event) => falseDialEvents.push(event));
  const invalidResult = await falseDialController.handoff(request());
  assert.equal(invalidResult.state, 'unknown');
  assert.equal(invalidResult.blocker.code, 'adapter_observation_invalid');
  assert.equal(falseDialEvents.some((event) => event.state === 'dialing'), false, 'a handoff must never emit a dial claim');
  assert.equal((await falseDialController.hangup(scope)).state, 'ended');
});

test('adapter timeout and malformed observation become ambiguous and prevent any new dial', async () => {
  let resolveDial;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    dialTimeoutMs: 10,
    adapter: createFakeAdapter({
      dial: async () => new Promise((resolve) => { resolveDial = resolve; }),
      hangup: async () => ({ state: 'ended', evidenceKind: 'idle_observed' }),
    }),
  });
  const result = await controller.dial(request());
  assert.equal(result.state, 'unknown');
  assert.equal(result.blocksNewCalls, true);
  await assert.rejects(
    controller.dial({ ...anotherScope, dialCapability: capability }),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_busy',
  );
  // The adapter promise resolves after the controller has already declared
  // ambiguity; no late resolve can cause an automatic retry or transition.
  resolveDial?.({ state: 'connected', evidenceKind: 'connected_observed' });
  assert.equal((await controller.hangup({ ...scope, reason: 'cleanup' })).state, 'ended');
});

test('bounded Phone Link digit failures remain visible in the native blocker', async () => {
  const controller = createLocalConciergeCallController({
    platform: 'win32',
    adapter: createFakeAdapter({
      dial: async () => ({
        state: 'unknown',
        evidenceKind: 'adapter_state_unknown',
        blocker: { code: 'phone_accumulator_update_timeout', action: 'take_over' },
      }),
      hangup: async () => ({ state: 'ended', evidenceKind: 'idle_observed' }),
    }),
  });
  const result = await controller.dial(request());
  assert.deepEqual(result.blocker, { code: 'phone_accumulator_update_timeout', action: 'take_over' });
  assert.equal(result.state, 'unknown');
  assert.equal(result.blocksNewCalls, true);
  assert.equal((await controller.hangup({ ...scope, reason: 'cleanup' })).state, 'ended');
});

test('exact stale-operation reconciliation stays locked until idle, then permits one later dial', async () => {
  let dialCount = 0;
  let cleanupCount = 0;
  const cleanupActions = [];
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      dial: async () => {
        dialCount += 1;
        return dialCount === 1
          ? {
              state: 'unknown',
              evidenceKind: 'adapter_state_unknown',
              blocker: { code: 'adapter_dial_failed', action: 'take_over' },
            }
          : { state: 'awaiting_user_dial', evidenceKind: 'user_dial_required' };
      },
      hangup: async (command) => {
        cleanupCount += 1;
        cleanupActions.push(command.action || null);
        return cleanupCount === 1
          ? {
              state: 'unknown',
              evidenceKind: 'adapter_state_unknown',
              blocker: { code: 'hangup_unverified', action: 'take_over' },
            }
          : { state: 'ended', evidenceKind: 'idle_observed' };
      },
    }),
  });

  const ambiguous = await controller.dial(request());
  assert.equal(ambiguous.state, 'unknown');
  assert.equal(ambiguous.blocksNewCalls, true);

  const stillAmbiguous = await controller.reconcile(scope);
  assert.equal(stillAmbiguous.state, 'unknown');
  assert.equal(stillAmbiguous.active, true);
  assert.deepEqual(stillAmbiguous.blocker, { code: 'hangup_unverified', action: 'take_over' });
  await assert.rejects(
    controller.dial({ ...anotherScope, dialCapability: capability }),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_busy',
  );

  const ended = await controller.reconcile(scope);
  assert.equal(ended.state, 'ended');
  assert.equal(ended.active, false);
  assert.equal(ended.blocksNewCalls, false);
  assert.deepEqual(cleanupActions, ['reconcile_idle', 'reconcile_idle'],
    'only reconciliation receives the observation-only native discriminator');
  assert.equal((await controller.reconcile(scope)).state, 'ended', 'verified cleanup is idempotent');

  const next = await controller.dial({ ...anotherScope, dialCapability: capability });
  assert.equal(next.state, 'awaiting_user_dial');
  assert.equal(dialCount, 2, 'reconciliation must never invoke dial');
  assert.equal((await controller.hangup({ ...anotherScope, reason: 'cleanup' })).state, 'ended');
  assert.equal(cleanupActions.at(-1), null, 'normal hangup must retain its existing native path');
});

test('reconciliation cannot take over a healthy active call or a mismatched operation', async () => {
  let cleanupCount = 0;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      dial: async () => ({ state: 'connected', evidenceKind: 'connected_observed' }),
      hangup: async () => {
        cleanupCount += 1;
        return { state: 'ended', evidenceKind: 'idle_observed' };
      },
    }),
  });
  assert.equal((await controller.dial(request())).state, 'connected');
  await assert.rejects(
    controller.reconcile(scope),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_busy',
  );
  await assert.rejects(
    controller.reconcile({ ...scope, candidateId: anotherScope.candidateId }),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_conflict',
  );
  await assert.rejects(
    controller.reconcile(anotherScope),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_not_found',
  );
  assert.equal(cleanupCount, 0);
  assert.equal(controller.status().state, 'connected');
  assert.equal(controller.status().blocksNewCalls, true);
  assert.equal((await controller.hangup({ ...scope, reason: 'cleanup' })).state, 'ended');
});

test('a malformed adapter observation is terminally ambiguous rather than guessed or retried', async () => {
  let dialCount = 0;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      dial: async () => {
        dialCount += 1;
        return { state: 'connected', evidenceKind: 'untrusted_free_text' };
      },
      hangup: async ({ report }) => report({ state: 'ended', evidenceKind: 'idle_observed' }),
    }),
  });
  const result = await controller.dial(request());
  assert.equal(result.state, 'unknown');
  assert.equal(result.blocker.code, 'adapter_observation_invalid');
  assert.equal(dialCount, 1);
  await assert.rejects(
    controller.dial({ ...anotherScope, dialCapability: capability }),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_busy',
  );
  await controller.hangup({ ...scope, reason: 'cleanup' });
});

test('late connected observation cannot defeat a concurrent Stop/hangup', async () => {
  let command;
  let releaseDial;
  const controller = createLocalConciergeCallController({
    platform: 'darwin',
    adapter: createFakeAdapter({
      dial: async (input) => {
        command = input;
        await new Promise((resolve) => { releaseDial = resolve; });
      },
      hangup: async ({ report }) => report({ state: 'ended', evidenceKind: 'idle_observed' }),
    }),
  });
  const dialPromise = controller.dial(request());
  for (let count = 0; count < 20 && !command; count += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.ok(command);
  const hangupPromise = controller.hangup({ ...scope, reason: 'user_stop' });
  command.report({ state: 'connected', evidenceKind: 'connected_observed' });
  releaseDial();
  assert.equal((await hangupPromise).state, 'ended');
  assert.equal((await dialPromise).state, 'ended');
  assert.equal(controller.status().state, 'idle');
});

test('unsupported host/platform is a safe blocked readiness result and no adapter command runs', async () => {
  let calls = 0;
  const controller = createLocalConciergeCallController({
    platform: 'linux',
    adapter: createFakeAdapter({
      probe: async () => { calls += 1; return assistedReadiness(); },
      dial: async () => { calls += 1; },
    }),
  });
  const readiness = await controller.readiness();
  assert.equal(readiness.supportLevel, 'unsupported');
  assert.equal(readiness.rows.find((row) => row.key === 'supported_os').blocker.code, 'unsupported_platform');
  const result = await controller.dial(request());
  assert.equal(result.state, 'blocked');
  assert.equal(result.blocker.code, 'unsupported_platform');
  assert.equal(calls, 0);
});

test('Windows inbound reservation shares the process-wide native call interlock', async () => {
  let adapterCalls = 0;
  const controller = createLocalConciergeCallController({
    platform: 'win32',
    adapter: createFakeAdapter({
      dial: async () => { adapterCalls += 1; },
      hangup: async () => { adapterCalls += 1; },
    }),
  });
  const inbound = {
    operationId: 'inbound-operation-1234',
    campaignId: 'inbound-campaign-1234',
    attemptId: 'inbound-attempt-1234',
    candidateId: 'inbound-ring-1234',
  };
  assert.equal(controller.reserveInbound(inbound).state, 'preparing');
  await assert.rejects(
    controller.dial(request()),
    (error) => error instanceof LocalConciergeCallControllerError && error.code === 'operation_busy',
  );
  assert.equal(controller.reportInbound(inbound, { state: 'ringing', evidenceKind: 'ringing_observed' }, { nativeActionStarted: true }).state, 'ringing');
  assert.equal(controller.reportInbound(inbound, { state: 'connected', evidenceKind: 'connected_observed' }, { nativeActionStarted: true }).state, 'connected');
  assert.equal(controller.reportInbound(inbound, { state: 'ended', evidenceKind: 'idle_observed' }).state, 'ended');
  assert.equal(controller.status().state, 'idle');
  assert.equal(adapterCalls, 0, 'inbound runtime owns its fixed answer/hangup primitives');
});

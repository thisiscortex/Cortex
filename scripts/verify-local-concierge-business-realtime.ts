import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createBusinessCallRealtimeAttemptRegistry,
} from '../lib/local-concierge/business-realtime-attempt';
import {
  createLocalConciergeCoordinator,
  type LocalConciergeBusinessRealtimeAdapter,
  type LocalConciergeBusinessRealtimeScope,
} from '../lib/local-concierge/coordinator';
import type {
  LocalConciergeNativeBridge,
  LocalConciergeNativeCallStatus,
  LocalConciergeNativeHandoffRequest,
  LocalConciergeNativeReadiness,
} from '../lib/local-concierge/native-bridge';
import { createLocalConciergeStore } from '../lib/local-concierge/store';

const NOW = Date.parse('2026-08-13T00:00:00.000Z');
const OWNER = { provider: 'codex' as const, sessionId: 'business-realtime-verifier-owner' };
const PHONE = '+84912345678';
const PURPOSE = 'Ask when they expect to be home and what they would like for dinner.';
const ORIGIN = 'http://127.0.0.1:43123';
const MEDIA_BOOTSTRAP = 'opaque_media_bootstrap_0001';
const BEARER_SHAPED_BOOTSTRAP = `bcrt1_${'a'.repeat(43)}`;

function expectCode(action: () => Promise<unknown>, code: string, message: string): Promise<void> {
  return assert.rejects(action, (error: unknown) => (
    !!error && typeof error === 'object' && (error as { code?: unknown }).code === code
  ), message);
}

function readiness(): LocalConciergeNativeReadiness {
  return {
    protocolVersion: 1,
    checkedAt: new Date(NOW).toISOString(),
    supportLevel: 'assisted',
    dialMode: 'disabled',
    currentCall: 'unknown',
    rows: [],
    selfTestAgeMs: null,
    compatibilityAllowlisted: false,
    readyForManualHandoff: true,
    readyForAssisted: false,
    readyForAutomated: false,
    readyForUnattended: false,
    readyForDial: false,
  };
}

function handoffStatus(input: LocalConciergeNativeHandoffRequest): LocalConciergeNativeCallStatus {
  return {
    protocolVersion: 1,
    active: false,
    blocksNewCalls: false,
    state: 'handoff_dispatched',
    sequence: 1,
    operation: {
      operationId: input.operationId,
      campaignId: input.campaignId,
      attemptId: input.attemptId,
      candidateId: input.candidateId,
    },
    blocker: null,
    dialMode: 'disabled',
  };
}

function stageApproveAndHandoff(input: {
  coordinator: ReturnType<typeof createLocalConciergeCoordinator>;
  purpose?: string;
}): Promise<{ campaignId: string; attemptId: string }> {
  const staged = input.coordinator.createDirectCall({
    owner: OWNER,
    phoneNumber: PHONE,
    purpose: input.purpose ?? PURPOSE,
  });
  const proposal = input.coordinator.requestCallAuthority(OWNER, staged.id);
  const proposalId = proposal.pendingCallAuthority?.id;
  assert.equal(typeof proposalId, 'string');
  input.coordinator.approveCallAuthorityFromRenderer({ owner: OWNER, campaignId: staged.id, proposalId: proposalId! });
  return input.coordinator.handoffToMacosPhone(OWNER, staged.id).then((completed) => {
    assert.equal(completed.status, 'handoff_dispatched');
    assert.equal(completed.callAuthority?.status, 'consumed');
    const attemptId = completed.attempts[0]?.id;
    assert.equal(typeof attemptId, 'string');
    return { campaignId: staged.id, attemptId: attemptId! };
  });
}

async function main(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-business-realtime-'));
  const hostScopes: LocalConciergeBusinessRealtimeScope[] = [];
  const leases: Array<Record<string, unknown>> = [];
  const callBriefs: string[] = [];
  const stops: LocalConciergeBusinessRealtimeScope[] = [];
  const handoffs: LocalConciergeNativeHandoffRequest[] = [];
  const registry = createBusinessCallRealtimeAttemptRegistry();
  const nativeBridge: Pick<LocalConciergeNativeBridge, 'readiness' | 'handoff'> = {
    readiness: async () => readiness(),
    handoff: async (input) => {
      handoffs.push({ ...input });
      return handoffStatus(input);
    },
  };
  const adapter: LocalConciergeBusinessRealtimeAdapter = {
    prepare: async ({ signal, ...scope }) => {
      assert.equal(signal.aborted, false);
      hostScopes.push({ ...scope });
      return {
        nativeRouteDigest: 'a'.repeat(64),
        nativeReceiptDigest: 'b'.repeat(64),
      };
    },
    startMuted: async ({ lease, callBrief, signal }) => {
      assert.equal(signal.aborted, false);
      leases.push({ ...lease });
      callBriefs.push(callBrief);
      return { muted: true, mediaBootstrap: MEDIA_BOOTSTRAP };
    },
    stop: async (scope) => {
      stops.push({ ...scope });
    },
  };

  try {
    const store = createLocalConciergeStore({ root });
    const coordinator = createLocalConciergeCoordinator({
      store,
      now: () => NOW,
      allowSyntheticDial: true,
      nativeBridge,
      macosContinuityCapabilityKey: Buffer.alloc(32, 53),
      businessRealtimeAdapter: adapter,
      allowSyntheticBusinessRealtime: true,
      businessRealtimeAttemptRegistry: registry,
    });

    // A direct-number draft, even with the injected adapter, cannot start AI
    // media before the exact authority and one-way manual handoff exist.
    const notReady = coordinator.createDirectCall({ owner: OWNER, phoneNumber: PHONE, purpose: PURPOSE });
    await expectCode(
      () => coordinator.startBusinessRealtimeForBoundCall({ owner: OWNER, campaignId: notReady.id, origin: ORIGIN, mode: 'manual_connected' }),
      'local_concierge_business_realtime_not_ready',
      'no AI media can start from a staged direct number',
    );
    assert.equal(hostScopes.length, 0);

    const { campaignId, attemptId } = await stageApproveAndHandoff({ coordinator });
    assert.equal(handoffs.length, 1);
    assert.equal(hostScopes.length, 0, 'the Phone handoff must not auto-start or auto-unmute AI media');
    assert.deepEqual(coordinator.businessRealtimeStatus(OWNER, campaignId), {
      state: 'ready_after_manual_connection', canStart: true, canStop: false, muted: true,
    });
    await expectCode(
      () => coordinator.startBusinessRealtimeForBoundCall({
        owner: { provider: OWNER.provider, sessionId: 'different-owner' },
        campaignId,
        origin: ORIGIN,
        mode: 'manual_connected',
      }),
      'local_concierge_campaign_not_found',
      'another renderer owner cannot acknowledge or start this handoff',
    );

    const started = await coordinator.startBusinessRealtimeForBoundCall({ owner: OWNER, campaignId, origin: ORIGIN, mode: 'manual_connected' });
    assert.equal(started.callAudio.state, 'active_muted');
    assert.equal(started.callAudio.muted, true);
    assert.equal(started.callAudio.canStop, true);
    assert.equal(started.mediaBootstrap, MEDIA_BOOTSTRAP, 'a host bootstrap is returned only as an opaque successful-start value');
    assert.equal(coordinator.reportBusinessRealtimeMediaState(OWNER, campaignId, 'media_connected').state, 'active_muted');
    const audioActive = coordinator.reportBusinessRealtimeMediaState(OWNER, campaignId, 'audio_active');
    assert.deepEqual(audioActive, {
      state: 'active',
      canStart: false,
      canStop: true,
      muted: false,
      mediaConnected: true,
      outputEnergyObserved: false,
    });
    const outputEnergy = coordinator.reportBusinessRealtimeMediaState(OWNER, campaignId, 'output_energy');
    assert.equal(outputEnergy.outputEnergyObserved, true);
    assert.deepEqual(callBriefs, [PURPOSE], 'only the host adapter receives the exact validated direct-call purpose');
    assert.ok(!JSON.stringify(started).includes(PURPOSE), 'a public start result must not reflect the host-only call brief');
    assert.equal(hostScopes.length, 1);
    assert.equal(leases.length, 1);
    assert.deepEqual(hostScopes[0], { owner: OWNER, campaignId, attemptId });
    assert.equal(leases[0]?.token, undefined, 'the adapter receives a consumed lease, never a renderer bearer');
    assert.equal(registry.activeCount(), 0, 'the one-use route bearer is consumed before host start');

    // A repeated click cannot create a second media session or a second route.
    const repeated = await coordinator.startBusinessRealtimeForBoundCall({ owner: OWNER, campaignId, origin: ORIGIN, mode: 'manual_connected' });
    assert.equal(repeated.callAudio.state, 'active');
    assert.equal(repeated.mediaBootstrap, undefined, 'a repeated click must not replay the one-use host bootstrap');
    assert.equal(hostScopes.length, 1);
    assert.equal(leases.length, 1);

    const stopped = await coordinator.stopBusinessRealtimeForTakeover(OWNER, campaignId);
    assert.equal(stopped.callAudio.state, 'unavailable');
    assert.equal(stopped.callAudio.canStart, false);
    assert.equal(stopped.callAudio.canStop, false);
    assert.deepEqual(stops, [{ owner: OWNER, campaignId, attemptId }]);
    await expectCode(
      () => coordinator.startBusinessRealtimeForBoundCall({ owner: OWNER, campaignId, origin: ORIGIN, mode: 'manual_connected' }),
      'local_concierge_business_realtime_not_ready',
      'takeover discards the private call brief rather than allowing a later restart',
    );
    assert.equal(callBriefs.length, 1, 'a stopped AI route cannot receive the purpose a second time');

    // Recreating the coordinator simulates a process restart: terminal
    // handoff evidence remains readable, but the brief map is intentionally
    // empty, so no host call can be started from durable campaign data alone.
    const restartedProcessCoordinator = createLocalConciergeCoordinator({
      store,
      now: () => NOW,
      allowSyntheticDial: true,
      nativeBridge,
      macosContinuityCapabilityKey: Buffer.alloc(32, 57),
      businessRealtimeAdapter: adapter,
      allowSyntheticBusinessRealtime: true,
      businessRealtimeAttemptRegistry: createBusinessCallRealtimeAttemptRegistry(),
    });
    assert.deepEqual(restartedProcessCoordinator.businessRealtimeStatus(OWNER, campaignId), {
      state: 'unavailable', canStart: false, canStop: false, muted: false,
    });
    await expectCode(
      () => restartedProcessCoordinator.startBusinessRealtimeForBoundCall({ owner: OWNER, campaignId, origin: ORIGIN, mode: 'manual_connected' }),
      'local_concierge_business_realtime_not_ready',
      'a process restart loses the host-only call brief and cannot rebuild it from the campaign',
    );
    assert.equal(callBriefs.length, 1, 'restart must not pass any durable campaign text to the host adapter');

    // The renderer form owns a raw purpose rather than a full chat command.
    // Its host-side staging path must use the same language normalizer as an
    // MCP-parsed turn before the private brief reaches Realtime.
    const formPurpose = 'Ask whether dinner is available in en.';
    const formHandoff = await stageApproveAndHandoff({ coordinator, purpose: formPurpose });
    await coordinator.startBusinessRealtimeForBoundCall({
      owner: OWNER,
      campaignId: formHandoff.campaignId,
      origin: ORIGIN,
      mode: 'manual_connected',
    });
    assert.equal(
      callBriefs[callBriefs.length - 1],
      'Requested speaking language (BCP-47): en. Ask whether dinner is available in en.',
      'a renderer-staged direct purpose must preserve an explicit language tag in the host-only Realtime brief',
    );
    await coordinator.stopBusinessRealtimeForTakeover(OWNER, formHandoff.campaignId);

    // An in-process recovery is the same security boundary for direct briefs:
    // it clears the map before returning any recovery snapshot and never lets
    // the formerly staged purpose cross back into an adapter.
    const recoveryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-business-realtime-recovery-'));
    try {
      const recoveryStore = createLocalConciergeStore({ root: recoveryRoot });
      const recoveryBriefs: string[] = [];
      const recoveryCoordinator = createLocalConciergeCoordinator({
        store: recoveryStore,
        now: () => NOW,
        allowSyntheticDial: true,
        nativeBridge,
        macosContinuityCapabilityKey: Buffer.alloc(32, 58),
        businessRealtimeAdapter: {
          prepare: async () => ({ nativeRouteDigest: '7'.repeat(64), nativeReceiptDigest: '8'.repeat(64) }),
          startMuted: async ({ callBrief }) => {
            recoveryBriefs.push(callBrief);
            return { muted: true };
          },
          stop: async () => undefined,
        },
        allowSyntheticBusinessRealtime: true,
        businessRealtimeAttemptRegistry: createBusinessCallRealtimeAttemptRegistry(),
      });
      const recoveryHandoff = await stageApproveAndHandoff({ coordinator: recoveryCoordinator });
      assert.equal(recoveryCoordinator.businessRealtimeStatus(OWNER, recoveryHandoff.campaignId).canStart, true);
      recoveryCoordinator.recover();
      assert.deepEqual(recoveryCoordinator.businessRealtimeStatus(OWNER, recoveryHandoff.campaignId), {
        state: 'unavailable', canStart: false, canStop: false, muted: false,
      });
      await expectCode(
        () => recoveryCoordinator.startBusinessRealtimeForBoundCall({
          owner: OWNER,
          campaignId: recoveryHandoff.campaignId,
          origin: ORIGIN,
          mode: 'manual_connected',
        }),
        'local_concierge_business_realtime_not_ready',
        'recovery discards the direct brief instead of resuming a host start',
      );
      assert.deepEqual(recoveryBriefs, []);
      const recoveryEventText = JSON.stringify(recoveryStore.events(recoveryHandoff.campaignId));
      assert.ok(!recoveryEventText.includes('business_realtime_manual_connection_acknowledged'), 'a missing recovered brief must fail before recording a new connection acknowledgement');
      assert.ok(!recoveryEventText.includes(PURPOSE), 'recovery must not persist the discarded brief');
    } finally {
      fs.rmSync(recoveryRoot, { recursive: true, force: true });
    }

    // The generic campaign Stop cannot retroactively change a terminal Phone
    // handoff, but an explicit user Stop still destroys the in-memory brief.
    // Otherwise a rejected terminal mutation could accidentally leave enough
    // private text to begin AI media later.
    const campaignStopRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-business-realtime-campaign-stop-'));
    try {
      const campaignStopStore = createLocalConciergeStore({ root: campaignStopRoot });
      const campaignStopBriefs: string[] = [];
      const campaignStopCoordinator = createLocalConciergeCoordinator({
        store: campaignStopStore,
        now: () => NOW,
        allowSyntheticDial: true,
        nativeBridge,
        macosContinuityCapabilityKey: Buffer.alloc(32, 59),
        businessRealtimeAdapter: {
          prepare: async () => ({ nativeRouteDigest: '9'.repeat(64), nativeReceiptDigest: '0'.repeat(64) }),
          startMuted: async ({ callBrief }) => {
            campaignStopBriefs.push(callBrief);
            return { muted: true };
          },
          stop: async () => undefined,
        },
        allowSyntheticBusinessRealtime: true,
        businessRealtimeAttemptRegistry: createBusinessCallRealtimeAttemptRegistry(),
      });
      const campaignStopHandoff = await stageApproveAndHandoff({ coordinator: campaignStopCoordinator });
      assert.equal(campaignStopCoordinator.businessRealtimeStatus(OWNER, campaignStopHandoff.campaignId).canStart, true);
      await expectCode(
        () => campaignStopCoordinator.stop(OWNER, campaignStopHandoff.campaignId),
        'local_concierge_terminal_transition',
        'terminal Phone handoff remains immutable',
      );
      assert.equal(campaignStopCoordinator.businessRealtimeStatus(OWNER, campaignStopHandoff.campaignId).canStart, false);
      await expectCode(
        () => campaignStopCoordinator.startBusinessRealtimeForBoundCall({
          owner: OWNER,
          campaignId: campaignStopHandoff.campaignId,
          origin: ORIGIN,
          mode: 'manual_connected',
        }),
        'local_concierge_business_realtime_not_ready',
        'generic Stop discards the brief even while preserving terminal handoff state',
      );
      assert.deepEqual(campaignStopBriefs, []);
    } finally {
      fs.rmSync(campaignStopRoot, { recursive: true, force: true });
    }

    const events = store.events(campaignId);
    const eventText = JSON.stringify(events);
    assert.ok(events.some((event) => event.type === 'campaign.business_realtime_manual_connection_acknowledged'));
    assert.ok(events.some((event) => event.type === 'campaign.business_realtime_started_muted'));
    assert.ok(events.some((event) => event.type === 'campaign.business_realtime_stopped_for_takeover'));
    for (const forbidden of [PHONE, PURPOSE, attemptId, MEDIA_BOOTSTRAP, 'a'.repeat(64), 'b'.repeat(64)]) {
      assert.ok(!eventText.includes(forbidden), `redacted events must not contain ${forbidden === PHONE ? 'the direct number' : 'host route material'}`);
    }
    const durableText = JSON.stringify(store.read(campaignId));
    assert.ok(!durableText.includes(PHONE), 'durable campaign state must not contain the direct number');
    assert.ok(!durableText.includes(PURPOSE), 'durable campaign state must not contain the direct purpose');

    // Stop must win while a host is only preparing its opaque route. `prepare`
    // is forbidden from starting media, so it receives no lease after takeover
    // and a late preparation result cannot invoke `startMuted`.
    const pendingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-business-realtime-pending-'));
    try {
      let resolvePreparation: (() => void) | null = null;
      let signalPreparation: (() => void) | null = null;
      const preparation = new Promise<void>((resolve) => { resolvePreparation = resolve; });
      const preparationStarted = new Promise<void>((resolve) => { signalPreparation = resolve; });
      let pendingStartMuted = 0;
      const pendingCoordinator = createLocalConciergeCoordinator({
        store: createLocalConciergeStore({ root: pendingRoot }),
        now: () => NOW,
        allowSyntheticDial: true,
        nativeBridge,
        macosContinuityCapabilityKey: Buffer.alloc(32, 54),
        businessRealtimeAdapter: {
          prepare: async () => {
            signalPreparation!();
            await preparation;
            return { nativeRouteDigest: 'c'.repeat(64), nativeReceiptDigest: 'd'.repeat(64) };
          },
          startMuted: async () => {
            pendingStartMuted += 1;
            return { muted: true };
          },
          stop: async () => undefined,
        },
        allowSyntheticBusinessRealtime: true,
        businessRealtimeAttemptRegistry: createBusinessCallRealtimeAttemptRegistry(),
      });
      const pendingHandoff = await stageApproveAndHandoff({ coordinator: pendingCoordinator });
      const pendingStart = pendingCoordinator.startBusinessRealtimeForBoundCall({
        owner: OWNER,
        campaignId: pendingHandoff.campaignId,
        origin: ORIGIN,
        mode: 'manual_connected',
      });
      await preparationStarted;
      const pendingStopped = await pendingCoordinator.stopBusinessRealtimeForTakeover(OWNER, pendingHandoff.campaignId);
      assert.equal(pendingStopped.callAudio.state, 'unavailable');
      resolvePreparation!();
      const pendingStartResult = await pendingStart;
      assert.equal(pendingStartResult.callAudio.state, 'unavailable');
      assert.equal(pendingStartMuted, 0, 'a stopped preparation must never receive a lease or start model audio');
    } finally {
      fs.rmSync(pendingRoot, { recursive: true, force: true });
    }

    // If an ambiguous host startup cannot be stopped, keep the exact route
    // owned and stop-only. It must not be cleared as "ready" for a second
    // start that could overlap potentially live host media.
    const uncertainRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-business-realtime-uncertain-'));
    try {
      let stopCalls = 0;
      let permitStop = false;
      const uncertainCoordinator = createLocalConciergeCoordinator({
        store: createLocalConciergeStore({ root: uncertainRoot }),
        now: () => NOW,
        allowSyntheticDial: true,
        nativeBridge,
        macosContinuityCapabilityKey: Buffer.alloc(32, 55),
        businessRealtimeAdapter: {
          prepare: async () => ({ nativeRouteDigest: 'e'.repeat(64), nativeReceiptDigest: 'f'.repeat(64) }),
          startMuted: async () => { throw new Error('host startup outcome is uncertain'); },
          stop: async () => {
            stopCalls += 1;
            if (!permitStop) throw new Error('host teardown outcome is uncertain');
          },
        },
        allowSyntheticBusinessRealtime: true,
        businessRealtimeAttemptRegistry: createBusinessCallRealtimeAttemptRegistry(),
      });
      const uncertainHandoff = await stageApproveAndHandoff({ coordinator: uncertainCoordinator });
      await expectCode(
        () => uncertainCoordinator.startBusinessRealtimeForBoundCall({
          owner: OWNER,
          campaignId: uncertainHandoff.campaignId,
          origin: ORIGIN,
          mode: 'manual_connected',
        }),
        'local_concierge_business_realtime_stop_unverified',
        'an ambiguous host start remains owned until its stop is verified',
      );
      assert.equal(stopCalls, 1);
      assert.deepEqual(uncertainCoordinator.businessRealtimeStatus(OWNER, uncertainHandoff.campaignId), {
        state: 'active_muted', canStart: false, canStop: true, muted: true,
      });
      const repeatedUncertainStart = await uncertainCoordinator.startBusinessRealtimeForBoundCall({
        owner: OWNER,
        campaignId: uncertainHandoff.campaignId,
        origin: ORIGIN,
        mode: 'manual_connected',
      });
      assert.equal(repeatedUncertainStart.callAudio.state, 'active_muted');
      assert.equal(stopCalls, 1, 'a repeated click cannot replace or start over an unverified host route');
      permitStop = true;
      const relinquished = await uncertainCoordinator.stopBusinessRealtimeForTakeover(OWNER, uncertainHandoff.campaignId);
      assert.equal(relinquished.callAudio.state, 'unavailable');
      assert.equal(stopCalls, 2, 'takeover may retry the same exact host teardown');
    } finally {
      fs.rmSync(uncertainRoot, { recursive: true, force: true });
    }

    // A future adapter cannot smuggle the attempt bearer through the optional
    // renderer bootstrap. It is a bounded opaque non-bearer handle or startup
    // fails and the host teardown runs before the campaign becomes ready again.
    const invalidBootstrapRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-business-realtime-bootstrap-'));
    try {
      let invalidBootstrapStops = 0;
      const invalidBootstrapStore = createLocalConciergeStore({ root: invalidBootstrapRoot });
      const invalidBootstrapCoordinator = createLocalConciergeCoordinator({
        store: invalidBootstrapStore,
        now: () => NOW,
        allowSyntheticDial: true,
        nativeBridge,
        macosContinuityCapabilityKey: Buffer.alloc(32, 56),
        businessRealtimeAdapter: {
          prepare: async () => ({ nativeRouteDigest: '1'.repeat(64), nativeReceiptDigest: '2'.repeat(64) }),
          startMuted: async () => ({ muted: true, mediaBootstrap: BEARER_SHAPED_BOOTSTRAP }),
          stop: async () => { invalidBootstrapStops += 1; },
        },
        allowSyntheticBusinessRealtime: true,
        businessRealtimeAttemptRegistry: createBusinessCallRealtimeAttemptRegistry(),
      });
      const invalidBootstrapHandoff = await stageApproveAndHandoff({ coordinator: invalidBootstrapCoordinator });
      await expectCode(
        () => invalidBootstrapCoordinator.startBusinessRealtimeForBoundCall({
          owner: OWNER,
          campaignId: invalidBootstrapHandoff.campaignId,
          origin: ORIGIN,
          mode: 'manual_connected',
        }),
        'local_concierge_business_realtime_start_failed',
        'a media bootstrap cannot carry the attempt bearer format',
      );
      assert.equal(invalidBootstrapStops, 1);
      assert.deepEqual(invalidBootstrapCoordinator.businessRealtimeStatus(OWNER, invalidBootstrapHandoff.campaignId), {
        state: 'ready_after_manual_connection', canStart: true, canStop: false, muted: true,
      });
      const invalidBootstrapEvents = JSON.stringify(invalidBootstrapStore.events(invalidBootstrapHandoff.campaignId));
      assert.ok(!invalidBootstrapEvents.includes(BEARER_SHAPED_BOOTSTRAP));
    } finally {
      fs.rmSync(invalidBootstrapRoot, { recursive: true, force: true });
    }

    // The public HTTP Realtime route remains independently guarded; this
    // orchestration never imports or invokes it.
    const genericRealtime = fs.readFileSync(path.join(process.cwd(), 'app/api/voice/realtime/start/route.ts'), 'utf8');
    assert.match(genericRealtime, /business_call_attempt_required/);
    const coordinatorSource = fs.readFileSync(path.join(process.cwd(), 'lib/local-concierge/coordinator.ts'), 'utf8');
    assert.doesNotMatch(coordinatorSource, /fetch\([^)]*voice\/realtime/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

await main();
console.log('PASS: exact direct-call authority, purpose-safe host brief, and manual connection acknowledgement gate muted, owner-bound AI call audio.');

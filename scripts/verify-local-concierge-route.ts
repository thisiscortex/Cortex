import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Keep the route test hermetic. All concierge modules are dynamically loaded
// after this state root is selected because lib/paths.ts resolves STATE_DIR at
// module evaluation time.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-local-concierge-route-'));
const previous = {
  CORTEX_PROJECT_DIR: process.env.CORTEX_PROJECT_DIR,
  CORTEX_LOCAL_CONCIERGE_ENABLED: process.env.CORTEX_LOCAL_CONCIERGE_ENABLED,
  CORTEX_LOCAL_CONCIERGE_MCP: process.env.CORTEX_LOCAL_CONCIERGE_MCP,
  CORTEX_LOCAL_CONCIERGE_DIRECT_CALL: process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL,
};
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_LOCAL_CONCIERGE_ENABLED = '1';
process.env.CORTEX_LOCAL_CONCIERGE_MCP = '1';
process.env.CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '1';

try {
  const [{ POST }, authorization, realtimeStart, runtimeModule, coordinatorModule, storeModule] = await Promise.all([
    import('../app/api/local-concierge/mcp/route'),
    import('../lib/local-concierge/mcp-authorization'),
    import('../app/api/voice/realtime/start/route'),
    import('../lib/local-concierge/runtime'),
    import('../lib/local-concierge/coordinator'),
    import('../lib/local-concierge/store'),
  ]);
  const origin = 'http://127.0.0.1:43123';

  // Business-call relay selection is not a renderer/model-controlled mode.
  // It must remain unavailable even before the normal realtime route begins
  // validating a regular SDP/session request.
  const rawBusinessCall = await realtimeStart.POST(new Request(`${origin}/api/voice/realtime/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'business-call' }),
  }));
  assert.equal(rawBusinessCall.status, 403);
  assert.equal((await rawBusinessCall.json() as { code?: unknown }).code, 'business_call_attempt_required');

  const evidenceDigest = 'a'.repeat(64);
  const capability = authorization.mintLocalConciergeMcpTurnCapability({
    provider: 'codex',
    sessionId: 'session-route-owner',
    turnId: 'turn-route-owner',
    origin,
    evidenceDigest,
  });

  const call = async (input: {
    token?: string;
    requestId: string;
    body: string | Record<string, unknown>;
  }) => {
    const response = await POST(new Request(`${origin}/api/local-concierge/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-cortex-local-concierge-token': input.token ?? capability.token,
        'x-cortex-local-concierge-mcp-request-id': input.requestId,
      },
      body: typeof input.body === 'string' ? input.body : JSON.stringify(input.body),
    }));
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };

  // Authentication must happen before any body parsing: malformed duplicate
  // JSON with a forged token remains a capability failure, not a schema oracle.
  const unauthorized = await call({
    token: 'f'.repeat(64),
    requestId: 'auth-before-body',
    body: '{"tool":"get_campaign","tool":"stop_campaign","arguments":{}}',
  });
  assert.equal(unauthorized.status, 403);
  assert.equal(unauthorized.body.code, 'local_concierge_capability_invalid');

  const duplicate = await call({
    requestId: 'duplicate-json',
    body: '{"tool":"get_campaign","tool":"stop_campaign","arguments":{}}',
  });
  assert.equal(duplicate.status, 400);
  assert.equal(duplicate.body.code, 'local_concierge_invalid_input');

  const safeSpec = {
    schemaVersion: 1,
    category: 'hotel',
    intent: 'reservation',
    timezone: 'Asia/Ho_Chi_Minh',
    location: { kind: 'explicit_area', label: 'District 3', countryCode: 'VN' },
    radiusMeters: 1_500,
    preferredLanguage: 'vi',
    callBudget: { maxAttempts: 2, maxTotalCallDurationMs: 300_000, allowBusyOrNoAnswerRetry: false },
    timeBudget: { maxWallClockMs: 600_000 },
    contactWindow: { kind: 'anytime' },
    template: {
      kind: 'hotel',
      checkInAt: '2026-08-14T14:00:00+07:00',
      checkOutAt: '2026-08-15T12:00:00+07:00',
      roomCount: 1,
      guestCount: 1,
      bedRequirement: 'queen',
      requiredAmenities: [],
      preferredAmenities: [],
      price: { maximumTotal: { amountMinor: 2_000_000, currency: 'VND' }, taxIncluded: true },
      cancellation: { allowUnknown: true },
    },
  };
  const createInput = { tool: 'create_campaign', arguments: { spec: safeSpec } };
  const created = await call({ requestId: 'create-once', body: createInput });
  assert.equal(created.status, 200);
  const campaign = (created.body.result as { campaign?: { id?: unknown; candidates?: unknown[] } }).campaign;
  assert.equal(typeof campaign?.id, 'string');
  assert.deepEqual(campaign?.candidates, []);
  const id = campaign!.id as string;

  // The private host route is not allowed to rely on the stdio sidecar for
  // decision-field validation. It must reject malformed `decide_commit`
  // requests before returning the deliberate "needs later user evidence"
  // policy result.
  const malformedDecisionId = await call({
    requestId: 'malformed-decision-id',
    body: {
      tool: 'decide_commit',
      arguments: { campaignId: id, decisionId: '../not-an-id', decision: 'approve' },
    },
  });
  assert.equal(malformedDecisionId.status, 400);
  assert.equal(malformedDecisionId.body.code, 'local_concierge_invalid_input');
  const malformedDecisionChoice = await call({
    requestId: 'malformed-decision-choice',
    body: {
      tool: 'decide_commit',
      arguments: { campaignId: id, decisionId: 'decision-safe-id', decision: 'later' },
    },
  });
  assert.equal(malformedDecisionChoice.status, 400);
  assert.equal(malformedDecisionChoice.body.code, 'local_concierge_invalid_input');

  // The same transport request is one idempotent operation, not a second
  // campaign creation or a new authority-bearing action.
  const replayed = await call({ requestId: 'create-once', body: createInput });
  assert.equal(replayed.status, 200);
  assert.deepEqual(replayed.body, created.body);

  const pii = await call({
    requestId: 'reject-pii',
    body: {
      tool: 'create_campaign',
      arguments: { spec: { ...safeSpec, caller: { callbackNumber: '+84900123456' } } },
    },
  });
  assert.equal(pii.status, 400);
  assert.equal(pii.body.code, 'local_concierge_mcp_pii_not_allowed');

  // A later turn in the same canonical session may reattach only a campaign
  // the coordinator confirms belongs to that provider/session owner.
  const sameOwner = authorization.mintLocalConciergeMcpTurnCapability({
    provider: 'codex',
    sessionId: 'session-route-owner',
    turnId: 'turn-route-later',
    origin,
    evidenceDigest: 'b'.repeat(64),
  });

  // A direct number is renderer-only even for a later provider turn in the
  // same canonical session. Safe read/Stop reattachment is allowed, but the
  // model must never manufacture a search, proposal, or start capability from
  // that visibility.
  const direct = runtimeModule.localConciergeRuntime().coordinator.createDirectCall({
    owner: { provider: 'codex', sessionId: 'session-route-owner' },
    phoneNumber: '+84987654321',
    purpose: 'Ask when they will be home and what they want for dinner.',
  });
  const directId = direct.id;
  const directAttached = await call({
    token: sameOwner.token,
    requestId: 'same-owner-direct-get',
    body: { tool: 'get_campaign', arguments: { campaignId: directId } },
  });
  assert.equal(directAttached.status, 200);
  assert.ok(!JSON.stringify(directAttached.body).includes('+84987654321'), 'MCP safe reads retain only a masked direct target');
  const directSearch = await call({
    token: sameOwner.token,
    requestId: 'direct-search-denied',
    body: { tool: 'search_candidates', arguments: { campaignId: directId } },
  });
  assert.equal(directSearch.status, 403);
  assert.equal(directSearch.body.code, 'local_concierge_direct_call_renderer_only');
  const directProposal = await call({
    token: sameOwner.token,
    requestId: 'direct-proposal-denied',
    body: { tool: 'request_call_authority', arguments: { campaignId: directId } },
  });
  assert.equal(directProposal.status, 403);
  assert.equal(directProposal.body.code, 'local_concierge_direct_call_renderer_only');
  const directStart = await call({
    token: sameOwner.token,
    requestId: 'direct-start-denied',
    body: { tool: 'start_campaign', arguments: { campaignId: directId, authorityId: 'direct-authority-id' } },
  });
  assert.equal(directStart.status, 403);
  assert.equal(directStart.body.code, 'local_concierge_direct_call_renderer_only');

  const attached = await call({
    token: sameOwner.token,
    requestId: 'same-owner-get',
    body: { tool: 'get_campaign', arguments: { campaignId: id } },
  });
  assert.equal(attached.status, 200);
  assert.equal((attached.body.result as { campaign?: { id?: unknown } }).campaign?.id, id);

  const otherOwner = authorization.mintLocalConciergeMcpTurnCapability({
    provider: 'codex',
    sessionId: 'session-route-other',
    turnId: 'turn-route-other',
    origin,
    evidenceDigest: 'c'.repeat(64),
  });
  const crossSession = await call({
    token: otherOwner.token,
    requestId: 'cross-session-get',
    body: { tool: 'get_campaign', arguments: { campaignId: id } },
  });
  assert.equal(crossSession.status, 404);
  assert.equal(crossSession.body.code, 'local_concierge_campaign_not_found');

  const draft = authorization.mintLocalConciergeMcpTurnCapability({
    provider: 'codex',
    sessionId: 'draft:turn-route-draft',
    turnId: 'turn-route-draft',
    origin,
    evidenceDigest: 'd'.repeat(64),
  });
  const draftCreate = await call({ token: draft.token, requestId: 'draft-create', body: createInput });
  assert.equal(draftCreate.status, 403);
  assert.equal(draftCreate.body.code, 'local_concierge_capability_invalid');

  // Stop is safe from a new same-owner turn and survives the expired MCP
  // transport. It dominates future work without treating a renderer/model
  // disconnect as consent to keep running.
  const stopped = await call({
    token: sameOwner.token,
    requestId: 'same-owner-stop',
    body: { tool: 'stop_campaign', arguments: { campaignId: id } },
  });
  assert.equal(stopped.status, 200);
  assert.equal((stopped.body.result as { campaign?: { status?: unknown } }).campaign?.status, 'stopped');

  // `call_direct_number_from_user_message` must not hold the stdio child's
  // 35-second transport envelope open while native readiness/dial may take up
  // to 75 seconds (the separate long-poll contract remains capped at 25).
  // Keep the exact coordinator that owns the private target
  // alive in a host background task, return its campaign/cursor promptly, and
  // persist a later failure without leaking the private cause.
  const directMessage = 'Use Call Assistant: call Alex at phone number +84900000001 and ask what time work starts tomorrow and confirm whether to bring lunch';
  const directCapability = authorization.mintLocalConciergeMcpTurnCapability({
    provider: 'codex',
    sessionId: 'session-route-async-direct',
    turnId: 'turn-route-async-direct',
    origin,
    evidenceDigest: 'e'.repeat(64),
    explicitCallConsent: true,
    actualUserMessage: directMessage,
  });
  const unsupportedDirectMessage = 'Ligue para +5511987654321 e pergunte se há uma mesa esta noite.';
  const unsupportedDirectCapability = authorization.mintLocalConciergeMcpTurnCapability({
    provider: 'codex',
    sessionId: 'session-route-unsupported-direct',
    turnId: 'turn-route-unsupported-direct',
    origin,
    evidenceDigest: 'f'.repeat(64),
    // A prompt-only path has no hidden renderer-review fallback. An unsupported
    // grammar is inert even when it has a plausible exact number and purpose.
    explicitCallConsent: false,
    actualUserMessage: unsupportedDirectMessage,
  });
  const asyncStore = storeModule.createLocalConciergeStore({ root: path.join(root, 'async-direct-state') });
  let readinessCalls = 0;
  let rejectReadiness!: (cause: unknown) => void;
  const pendingReadiness = new Promise<never>((_resolve, reject) => { rejectReadiness = reject; });
  const asyncCoordinator = coordinatorModule.createLocalConciergeCoordinator({
    store: asyncStore,
    allowSyntheticDial: true,
    // The automatic lifecycle fixture deliberately stops at native readiness,
    // but it must still model the isolated call-audio adapter the coordinator
    // now requires before it can begin any Phone operation.
    allowSyntheticBusinessRealtime: true,
    businessRealtimeAdapter: {
      prepare: async () => ({ nativeRouteDigest: '7'.repeat(64), nativeReceiptDigest: '8'.repeat(64) }),
      startMuted: async () => ({ muted: true, mediaBootstrap: 'opaque_route_fixture_media_bootstrap_0001' }),
      stop: async () => undefined,
    },
    macosContinuityCapabilityKey: Buffer.alloc(32, 17),
    nativeBridge: {
      readiness: async () => {
        readinessCalls += 1;
        return pendingReadiness;
      },
      handoff: async () => { throw new Error('manual handoff must not run'); },
      dial: async () => { throw new Error('dial must not run before readiness'); },
      hangup: async () => { throw new Error('hangup must not run before readiness'); },
      status: async () => ({
        protocolVersion: 1,
        active: false,
        blocksNewCalls: false,
        state: 'idle',
        sequence: 0,
        operation: null,
        blocker: null,
        dialMode: 'automated',
      }),
    },
  });
  const runtimeRoot = globalThis as typeof globalThis & { __cortexLocalConciergeRuntime?: unknown };
  const priorRuntime = runtimeRoot.__cortexLocalConciergeRuntime;
  runtimeRoot.__cortexLocalConciergeRuntime = Object.freeze({
    store: asyncStore,
    coordinator: asyncCoordinator,
    businessRealtimeAvailable: false,
  });
  assert.equal(
    (globalThis as typeof globalThis & { __cortexLocalConciergeCampaignLease?: unknown }).__cortexLocalConciergeCampaignLease,
    undefined,
    'the focused async route fixture must start without a campaign lease',
  );
  let promptTimer: ReturnType<typeof setTimeout> | undefined;
  const unhandled: unknown[] = [];
  const onUnhandled = (cause: unknown) => { unhandled.push(cause); };
  process.on('unhandledRejection', onUnhandled);
  try {
    const directInput = { tool: 'call_direct_number_from_user_message', arguments: {} };

    // There is no visible Concierge review panel. An unsupported grammar must
    // fail at the host boundary, without staging a dead review campaign or
    // triggering native readiness/dial work.
    const unsupportedDirect = await call({
      token: unsupportedDirectCapability.token,
      requestId: 'unsupported-direct',
      body: directInput,
    });
    assert.equal(unsupportedDirect.status, 403);
    assert.equal(unsupportedDirect.body.code, 'local_concierge_direct_call_intent_unavailable');
    assert.equal(readinessCalls, 0, 'an unsupported command must not call native readiness');
    assert.ok(!JSON.stringify(unsupportedDirect.body).includes('+5511987654321'));
    assert.ok(!JSON.stringify(unsupportedDirect.body).includes('mesa esta noite'));

    const scheduled = await Promise.race([
      call({ token: directCapability.token, requestId: 'async-direct-schedule', body: directInput }),
      new Promise<never>((_resolve, reject) => {
        promptTimer = setTimeout(() => reject(new Error('direct call route waited for native lifecycle')), 2_000);
      }),
    ]);
    if (promptTimer) clearTimeout(promptTimer);
    assert.equal(scheduled.status, 200);
    const scheduledResult = scheduled.body.result as {
      campaign?: { id?: unknown; status?: unknown; nextEventSequence?: unknown };
      cursor?: unknown;
      start?: { state?: unknown };
    };
    assert.equal(typeof scheduledResult.campaign?.id, 'string');
    assert.equal(scheduledResult.campaign?.status, 'awaiting_call_authority');
    assert.equal(scheduledResult.start?.state, 'scheduled');
    assert.equal(scheduledResult.cursor, (scheduledResult.campaign?.nextEventSequence as number) - 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(readinessCalls, 1, 'one background start must own the pending native lifecycle');

    const replayedDirect = await call({
      token: directCapability.token,
      requestId: 'async-direct-schedule',
      body: directInput,
    });
    assert.deepEqual(replayedDirect.body, scheduled.body, 'request id replay must not consume/schedule a second direct call');
    assert.equal(readinessCalls, 1);

    const campaignId = scheduledResult.campaign!.id as string;
    rejectReadiness(new Error(`private bridge failure for ${directMessage}`));
    let recovered = asyncCoordinator.get(
      { provider: 'codex', sessionId: 'session-route-async-direct' },
      campaignId,
    );
    for (let index = 0; index < 100 && recovered.status !== 'recovery_required'; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      recovered = asyncCoordinator.get(
        { provider: 'codex', sessionId: 'session-route-async-direct' },
        campaignId,
      );
    }
    assert.equal(recovered.status, 'recovery_required');
    assert.equal(recovered.callAuthority?.status, 'revoked');
    assert.equal(recovered.blockers[0]?.code, 'automatic_phone_start_failed');
    const durable = JSON.stringify({ snapshot: asyncStore.read(campaignId), events: asyncStore.events(campaignId) });
    assert.ok(durable.includes('campaign.automatic_phone_start_failed'));
    assert.ok(!durable.includes('+84900000001'));
    assert.ok(!durable.includes('private bridge failure'));

    const waited = await call({
      token: directCapability.token,
      requestId: 'async-direct-wait',
      body: {
        tool: 'wait_for_campaign',
        arguments: { campaignId, cursor: scheduledResult.cursor, timeoutMs: 100 },
      },
    });
    assert.equal(waited.status, 200);
    assert.equal((waited.body.result as { campaign?: { status?: unknown } }).campaign?.status, 'recovery_required');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unhandled, [], 'background native rejection must have a host-owned rejection sink');
  } finally {
    if (promptTimer) clearTimeout(promptTimer);
    process.off('unhandledRejection', onUnhandled);
    if (priorRuntime === undefined) delete runtimeRoot.__cortexLocalConciergeRuntime;
    else runtimeRoot.__cortexLocalConciergeRuntime = priorRuntime;
  }

  // Runtime construction is a process boundary: private direct-call material
  // has disappeared, so an old nonterminal campaign must be recovered before
  // any route can make it appear live again.
  delete runtimeRoot.__cortexLocalConciergeRuntime;
  const recoveredRuntime = runtimeModule.localConciergeRuntime();
  const recoveredDirect = recoveredRuntime.coordinator.get(
    { provider: 'codex', sessionId: 'session-route-owner' },
    directId,
  );
  assert.equal(recoveredDirect.status, 'recovery_required');
  assert.equal(recoveredDirect.blockers[0]?.code, 'recovery_required');

  for (const item of [capability, sameOwner, otherOwner, draft, directCapability, unsupportedDirectCapability]) {
    authorization.revokeLocalConciergeMcpTurnCapability(item.token);
  }
  console.log('PASS: Local Concierge MCP owner route is scoped/idempotent, rejects unsupported prompt-only direct commands without staging, and schedules verified direct calls outside the bounded bridge request.');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import {
  createLocalConciergeNativeBridge,
  LOCAL_CONCIERGE_HOST_PATHS,
  LOCAL_CONCIERGE_HOST_TOKEN_HEADER,
  LocalConciergeNativeBridgeError,
  localConciergeNativeHostAvailable,
} from '../lib/local-concierge/native-bridge';

const hostEnv = Object.freeze({
  ELECTRON_LOCAL_CONCIERGE_HOST_URL: 'http://127.0.0.1:39123/',
  ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN: 'a'.repeat(64),
});

const operation = Object.freeze({
  operationId: 'operation-12345678',
  campaignId: 'campaign-12345678',
  attemptId: 'attempt-12345678',
  candidateId: 'candidate-12345678',
});
const dialCapability = 'opaque_capability_1234567890';

const readinessRows = [
  'supported_os',
  'adapter_contract',
  'call_app',
  'call_app_onboarding',
  'phone_reachability',
  'connectivity',
  'accessibility',
  'automation',
  'microphone',
  'output',
  'capture',
  'audio_route',
  'self_test',
  'current_call',
  'compatibility',
].map((key) => ({ key, status: 'pass' }));

function success(result: unknown): Response {
  return new Response(JSON.stringify({ protocolVersion: 1, ok: true, result }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function nativeReadiness() {
  return {
    protocolVersion: 1,
    checkedAt: '2026-08-13T00:00:00.000Z',
    supportLevel: 'assisted',
    dialMode: 'assisted',
    currentCall: 'idle',
    rows: readinessRows,
    selfTestAgeMs: null,
    compatibilityAllowlisted: false,
    readyForManualHandoff: true,
    readyForAssisted: true,
    readyForAutomated: false,
    readyForUnattended: false,
    readyForDial: true,
  };
}

function windowsAutomatedNativeReadiness() {
  return {
    ...nativeReadiness(),
    supportLevel: 'automated',
    dialMode: 'automated',
    selfTestAgeMs: 0,
    compatibilityAllowlisted: true,
    readyForAutomated: true,
    readyForUnattended: false,
    readyForDial: true,
    rows: readinessRows.map((row) => row.key === 'accessibility'
      ? { ...row, status: 'not_applicable' }
      : row),
  };
}

function idleStatus() {
  return {
    protocolVersion: 1,
    active: false,
    blocksNewCalls: false,
    state: 'idle',
    sequence: 0,
    operation: null,
    blocker: null,
    dialMode: null,
  };
}

function awaitingUserDialStatus() {
  return {
    protocolVersion: 1,
    active: true,
    blocksNewCalls: true,
    state: 'awaiting_user_dial',
    sequence: 2,
    operation,
    blocker: null,
    dialMode: 'assisted',
  };
}

function handoffDispatchedStatus() {
  return {
    protocolVersion: 1,
    active: false,
    blocksNewCalls: false,
    state: 'handoff_dispatched',
    sequence: 2,
    operation,
    blocker: null,
    dialMode: 'assisted',
  };
}

function endedStatus() {
  return {
    protocolVersion: 1,
    active: false,
    blocksNewCalls: false,
    state: 'ended',
    sequence: 4,
    operation,
    blocker: null,
    dialMode: 'assisted',
  };
}

assert.equal(localConciergeNativeHostAvailable({}), false, 'a web-only server must not pretend it has a native controller');
assert.equal(localConciergeNativeHostAvailable(hostEnv), true, 'a valid fixed Electron host configuration should be accepted');
assert.equal(localConciergeNativeHostAvailable({
  ...hostEnv,
  ELECTRON_LOCAL_CONCIERGE_HOST_URL: 'https://127.0.0.1:39123/',
}), false, 'HTTPS/remote-style host configuration must not broaden the bridge');
assert.equal(localConciergeNativeHostAvailable({
  ...hostEnv,
  ELECTRON_LOCAL_CONCIERGE_HOST_URL: 'http://localhost:39123/',
}), false, 'the server must use Electron\'s exact IPv4 loopback listener');
assert.equal(localConciergeNativeHostAvailable({
  ...hostEnv,
  ELECTRON_LOCAL_CONCIERGE_HOST_URL: 'http://127.0.0.1:39123/v1/other',
}), false, 'the environment cannot pick a controller path');

assert.throws(
  () => createLocalConciergeNativeBridge({ env: {} }),
  (error: unknown) => error instanceof LocalConciergeNativeBridgeError
    && error.code === 'local_concierge_desktop_required'
    && error.status === 503,
  'the missing controller path must fail closed with a stable desktop-required error',
);

const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
const bridge = createLocalConciergeNativeBridge({
  env: hostEnv,
  fetchImpl: async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.readiness)) return success(nativeReadiness());
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.selfTest)) return success(nativeReadiness());
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.status)) return success(idleStatus());
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.dial)) return success(awaitingUserDialStatus());
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.inboundRelease)) return success(endedStatus());
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.handoff)) return success(handoffDispatchedStatus());
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.hangup)) return success(idleStatus());
    if (url.endsWith(LOCAL_CONCIERGE_HOST_PATHS.reconcile)) return success(endedStatus());
    throw new Error(`unexpected endpoint ${url}`);
  },
});

const observedReadiness = await bridge.readiness();
assert.equal(observedReadiness.readyForAssisted, true);
assert.equal(observedReadiness.readyForManualHandoff, true);
assert.equal((await bridge.selfTest()).supportLevel, 'assisted');
assert.equal((await bridge.status()).state, 'idle');
assert.equal((await bridge.dial({ ...operation, dialCapability })).state, 'awaiting_user_dial');
const handoff = await bridge.handoff({ ...operation, dialCapability });
assert.equal(handoff.state, 'handoff_dispatched');
assert.equal(handoff.active, false, 'an external handoff must not be represented as an active call');
assert.equal(handoff.blocksNewCalls, false, 'an external handoff releases the native operation');
assert.equal((await bridge.releaseInbound(operation)).state, 'ended');
assert.equal((await bridge.hangup(operation)).state, 'idle');
assert.equal((await bridge.reconcile(operation)).state, 'ended');

const windowsBridge = createLocalConciergeNativeBridge({
  env: hostEnv,
  fetchImpl: async (input) => input.toString().endsWith(LOCAL_CONCIERGE_HOST_PATHS.readiness)
    ? success(windowsAutomatedNativeReadiness())
    : success(idleStatus()),
});
const windowsReadiness = await windowsBridge.readiness();
assert.equal(windowsReadiness.readyForAutomated, true, 'Windows not-applicable accessibility must not block automation');
assert.equal(windowsReadiness.readyForDial, true);

assert.deepEqual(
  calls.map(({ url, init }) => ({
    pathname: new URL(url).pathname,
    method: init?.method,
    token: new Headers(init?.headers).get(LOCAL_CONCIERGE_HOST_TOKEN_HEADER),
    contentType: new Headers(init?.headers).get('content-type'),
    body: init?.body,
  })),
  [
    { pathname: LOCAL_CONCIERGE_HOST_PATHS.readiness, method: 'GET', token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN, contentType: null, body: undefined },
    { pathname: LOCAL_CONCIERGE_HOST_PATHS.selfTest, method: 'POST', token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN, contentType: null, body: undefined },
    { pathname: LOCAL_CONCIERGE_HOST_PATHS.status, method: 'GET', token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN, contentType: null, body: undefined },
    {
      pathname: LOCAL_CONCIERGE_HOST_PATHS.dial,
      method: 'POST',
      token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN,
      contentType: 'application/json',
      body: JSON.stringify({ ...operation, dialCapability }),
    },
    {
      pathname: LOCAL_CONCIERGE_HOST_PATHS.handoff,
      method: 'POST',
      token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN,
      contentType: 'application/json',
      body: JSON.stringify({ ...operation, dialCapability }),
    },
    {
      pathname: LOCAL_CONCIERGE_HOST_PATHS.inboundRelease,
      method: 'POST',
      token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN,
      contentType: 'application/json',
      body: JSON.stringify(operation),
    },
    {
      pathname: LOCAL_CONCIERGE_HOST_PATHS.hangup,
      method: 'POST',
      token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN,
      contentType: 'application/json',
      body: JSON.stringify(operation),
    },
    {
      pathname: LOCAL_CONCIERGE_HOST_PATHS.reconcile,
      method: 'POST',
      token: hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN,
      contentType: 'application/json',
      body: JSON.stringify(operation),
    },
  ],
  'the bridge must use only fixed endpoint paths, fixed host auth, and fixed opaque request shapes',
);

for (const invalid of [
  { ...operation, dialCapability, phoneNumber: '+84901234567' },
  { ...operation, candidateId: '84901234567', dialCapability },
  { ...operation, operationId: '84-9012-34567', dialCapability },
  { ...operation, dialCapability, purpose: 'reserve a hotel room' },
  { ...operation, dialCapability, deviceName: 'private microphone' },
  { ...operation, dialCapability, selector: 'AXButton:Dial' },
  { ...operation, dialCapability, url: 'facetime://+84901234567' },
  { ...operation, dialCapability: '+84901234567' },
]) {
  assert.throws(
    () => bridge.dial(invalid as never),
    (error: unknown) => error instanceof LocalConciergeNativeBridgeError && error.code === 'local_concierge_native_request_invalid',
    'native bridge input must never accept raw target/device/selector data',
  );
  assert.throws(
    () => bridge.handoff(invalid as never),
    (error: unknown) => error instanceof LocalConciergeNativeBridgeError && error.code === 'local_concierge_native_request_invalid',
    'manual handoff input must never accept raw target/device/selector data',
  );
}

assert.throws(
  () => bridge.hangup({ ...operation, purpose: 'reservation' } as never),
  (error: unknown) => error instanceof LocalConciergeNativeBridgeError
    && error.code === 'local_concierge_native_request_invalid',
  'native bridge hangup must not accept a purpose or any other model-controlled native command field',
);
assert.throws(
  () => bridge.reconcile({ ...operation, reason: 'cleanup' } as never),
  (error: unknown) => error instanceof LocalConciergeNativeBridgeError
    && error.code === 'local_concierge_native_request_invalid',
  'native bridge reconcile must accept only the exact status-returned opaque scope',
);

const malformedReadinessBridge = createLocalConciergeNativeBridge({
  env: hostEnv,
  fetchImpl: async () => success({ ...nativeReadiness(), readyForDial: false }),
});
await assert.rejects(
  malformedReadinessBridge.readiness(),
  (error: unknown) => error instanceof LocalConciergeNativeBridgeError
    && error.code === 'local_concierge_host_protocol_error'
    && error.status === 502,
  'derived native readiness claims must be checked rather than trusted',
);

const malformedManualHandoffReadinessBridge = createLocalConciergeNativeBridge({
  env: hostEnv,
  fetchImpl: async () => success({ ...nativeReadiness(), readyForManualHandoff: false }),
});
await assert.rejects(
  malformedManualHandoffReadinessBridge.readiness(),
  (error: unknown) => error instanceof LocalConciergeNativeBridgeError
    && error.code === 'local_concierge_host_protocol_error'
    && error.status === 502,
  'manual-handoff readiness must be derived and checked rather than trusted',
);

const calendarOverflowReadinessBridge = createLocalConciergeNativeBridge({
  env: hostEnv,
  fetchImpl: async () => success({ ...nativeReadiness(), checkedAt: '2026-02-30T00:00:00.000Z' }),
});
await assert.rejects(
  calendarOverflowReadinessBridge.readiness(),
  (error: unknown) => error instanceof LocalConciergeNativeBridgeError
    && error.code === 'local_concierge_host_protocol_error'
    && error.status === 502,
  'a calendar-overflow controller timestamp must not normalize into trusted readiness evidence',
);

const remoteFailureBridge = createLocalConciergeNativeBridge({
  env: hostEnv,
  fetchImpl: async () => new Response(JSON.stringify({
    protocolVersion: 1,
    ok: false,
    error: { code: 'operation_busy' },
  }), { status: 409, headers: { 'content-type': 'application/json' } }),
});
await assert.rejects(
  remoteFailureBridge.status(),
  (error: unknown) => error instanceof LocalConciergeNativeBridgeError
    && error.code === 'operation_busy'
    && error.status === 409
    && !error.message.includes(hostEnv.ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN),
  'host failures may expose only bounded stable codes and never the launch token',
);

console.log('local concierge native bridge verification passed');

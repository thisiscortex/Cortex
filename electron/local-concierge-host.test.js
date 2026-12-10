'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  LOCAL_CONCIERGE_HOST_TOKEN_HEADER,
  LOCAL_CONCIERGE_HOST_PATHS,
  createLocalConciergeHost,
  startLocalConciergeHost,
} = require('./local-concierge-host');

const token = 'a'.repeat(64);
const operation = Object.freeze({
  operationId: 'operation-12345678',
  campaignId: 'campaign-12345678',
  attemptId: 'attempt-12345678',
  candidateId: 'candidate-12345678',
});
const dialCapability = 'opaque_capability_1234567890';

function readinessRows() {
  return [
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
}

function readiness() {
  return {
    protocolVersion: 1,
    checkedAt: '2026-08-13T00:00:00.000Z',
    supportLevel: 'assisted',
    dialMode: 'assisted',
    currentCall: 'idle',
    rows: readinessRows(),
    selfTestAgeMs: null,
    compatibilityAllowlisted: false,
    readyForManualHandoff: true,
    readyForAssisted: true,
    readyForAutomated: false,
    readyForUnattended: false,
    readyForDial: true,
  };
}

function automatedWindowsReadiness() {
  return {
    ...readiness(),
    supportLevel: 'automated',
    dialMode: 'automated',
    selfTestAgeMs: 0,
    compatibilityAllowlisted: true,
    readyForAutomated: true,
    readyForUnattended: false,
    readyForDial: true,
    rows: readinessRows().map((row) => row.key === 'accessibility'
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

function activeStatus() {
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

function fakeController() {
  const calls = [];
  return {
    calls,
    async readiness() {
      calls.push(['readiness']);
      return readiness();
    },
    async selfTest() {
      calls.push(['selfTest']);
      return readiness();
    },
    status() {
      calls.push(['status']);
      return idleStatus();
    },
    async dial(input) {
      calls.push(['dial', input]);
      return activeStatus();
    },
    async watchInbound() {
      calls.push(['inboundWatch']);
      return { state: 'idle' };
    },
    async answer(input) {
      calls.push(['answer', input]);
      return activeStatus();
    },
    async releaseInbound(input) {
      calls.push(['inboundRelease', input]);
      return endedStatus();
    },
    async handoff(input) {
      calls.push(['handoff', input]);
      return handoffDispatchedStatus();
    },
    async hangup(input) {
      calls.push(['hangup', input]);
      return idleStatus();
    },
    async reconcile(input) {
      calls.push(['reconcile', input]);
      return endedStatus();
    },
    async dispose() {
      calls.push(['dispose']);
    },
  };
}

function request(host, pathname, {
  method = 'GET',
  body,
  hostToken = token,
  headers = {},
} = {}) {
  const endpoint = new URL(host.url);
  const payload = body === undefined ? undefined : Buffer.from(body, 'utf8');
  return new Promise((resolve, reject) => {
    const requestHeaders = {
      [LOCAL_CONCIERGE_HOST_TOKEN_HEADER]: hostToken,
      ...headers,
      ...(payload ? { 'content-length': String(payload.length) } : {}),
    };
    const client = http.request({
      hostname: endpoint.hostname,
      port: endpoint.port,
      path: pathname,
      method,
      headers: requestHeaders,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    client.once('error', reject);
    if (payload) client.end(payload);
    else client.end();
  });
}

function envelope(result) {
  assert.match(result.headers['content-type'] || '', /^application\/json/i);
  return JSON.parse(result.text);
}

test('host exposes only fixed authenticated loopback controller endpoints', async () => {
  const controller = fakeController();
  const host = await startLocalConciergeHost({ controller, token });
  try {
    assert.match(host.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.equal(host.token, token);

    const ready = await request(host, LOCAL_CONCIERGE_HOST_PATHS.readiness);
    assert.equal(ready.status, 200);
    assert.deepEqual(envelope(ready), { protocolVersion: 1, ok: true, result: readiness() });

    const selfTest = await request(host, LOCAL_CONCIERGE_HOST_PATHS.selfTest, { method: 'POST' });
    assert.equal(selfTest.status, 200);
    assert.deepEqual(envelope(selfTest), { protocolVersion: 1, ok: true, result: readiness() });

    const status = await request(host, LOCAL_CONCIERGE_HOST_PATHS.status);
    assert.equal(status.status, 200);
    assert.deepEqual(envelope(status), { protocolVersion: 1, ok: true, result: idleStatus() });

    const inboundWatch = await request(host, LOCAL_CONCIERGE_HOST_PATHS.inboundWatch);
    assert.equal(inboundWatch.status, 200);
    assert.deepEqual(envelope(inboundWatch), { protocolVersion: 1, ok: true, result: { state: 'idle' } });

    const answer = await request(host, LOCAL_CONCIERGE_HOST_PATHS.answer, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(operation),
    });
    assert.equal(answer.status, 200);
    assert.deepEqual(envelope(answer), { protocolVersion: 1, ok: true, result: activeStatus() });

    const inboundRelease = await request(host, LOCAL_CONCIERGE_HOST_PATHS.inboundRelease, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(operation),
    });
    assert.equal(inboundRelease.status, 200);
    assert.deepEqual(envelope(inboundRelease), { protocolVersion: 1, ok: true, result: endedStatus() });

    const dial = await request(host, LOCAL_CONCIERGE_HOST_PATHS.dial, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...operation, dialCapability }),
    });
    assert.equal(dial.status, 200);
    assert.deepEqual(envelope(dial), { protocolVersion: 1, ok: true, result: activeStatus() });

    const handoff = await request(host, LOCAL_CONCIERGE_HOST_PATHS.handoff, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...operation, dialCapability }),
    });
    assert.equal(handoff.status, 200);
    assert.deepEqual(envelope(handoff), { protocolVersion: 1, ok: true, result: handoffDispatchedStatus() });

    const hangup = await request(host, LOCAL_CONCIERGE_HOST_PATHS.hangup, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(operation),
    });
    assert.equal(hangup.status, 200);
    assert.deepEqual(envelope(hangup), { protocolVersion: 1, ok: true, result: idleStatus() });

    const reconciled = await request(host, LOCAL_CONCIERGE_HOST_PATHS.reconcile, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(operation),
    });
    assert.equal(reconciled.status, 200);
    assert.deepEqual(envelope(reconciled), { protocolVersion: 1, ok: true, result: endedStatus() });

    assert.deepEqual(controller.calls, [
      ['readiness'],
      ['selfTest'],
      ['status'],
      ['inboundWatch'],
      ['answer', operation],
      ['inboundRelease', operation],
      ['dial', { ...operation, dialCapability }],
      ['handoff', { ...operation, dialCapability }],
      ['hangup', operation],
      ['reconcile', operation],
    ]);
  } finally {
    await host.close();
  }
  assert.deepEqual(controller.calls.at(-1), ['dispose']);
});

test('authentication happens before route/body processing and never calls the controller', async () => {
  const controller = fakeController();
  const host = await startLocalConciergeHost({ controller, token });
  try {
    const unauthorized = await request(host, LOCAL_CONCIERGE_HOST_PATHS.dial, {
      method: 'POST',
      hostToken: 'b'.repeat(64),
      headers: { 'content-type': 'application/json' },
      // Duplicate JSON keys and a target-looking value must not be parsed or
      // validated before the per-launch token is checked.
      body: '{"operationId":"first","operationId":"second","phoneNumber":"+84901234567"}',
    });
    assert.equal(unauthorized.status, 401);
    assert.deepEqual(envelope(unauthorized), { protocolVersion: 1, ok: false, error: { code: 'unauthorized' } });
    assert.deepEqual(controller.calls, []);

    const malformedToken = await request(host, LOCAL_CONCIERGE_HOST_PATHS.status, { hostToken: 'not valid token' });
    assert.equal(malformedToken.status, 401);
    assert.deepEqual(controller.calls, []);
  } finally {
    await host.close();
  }
});

test('host rejects methods, query paths, duplicate keys, and all raw target/control fields', async () => {
  const controller = fakeController();
  const host = await startLocalConciergeHost({ controller, token });
  try {
    const wrongMethod = await request(host, LOCAL_CONCIERGE_HOST_PATHS.readiness, { method: 'POST' });
    assert.equal(wrongMethod.status, 405);
    assert.deepEqual(envelope(wrongMethod), { protocolVersion: 1, ok: false, error: { code: 'method_not_allowed' } });

    const query = await request(host, `${LOCAL_CONCIERGE_HOST_PATHS.status}?target=%2B84901234567`);
    assert.equal(query.status, 404);

    const duplicate = await request(host, LOCAL_CONCIERGE_HOST_PATHS.dial, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: `{"operationId":"${operation.operationId}","operationId":"different","campaignId":"${operation.campaignId}","attemptId":"${operation.attemptId}","candidateId":"${operation.candidateId}","dialCapability":"${dialCapability}"}`,
    });
    assert.equal(duplicate.status, 400);

    for (const forbidden of [
      { ...operation, dialCapability, phoneNumber: '+84901234567' },
      { ...operation, candidateId: '84901234567', dialCapability },
      { ...operation, operationId: '84-9012-34567', dialCapability },
      { ...operation, dialCapability, purpose: 'reserve a hotel room' },
      { ...operation, dialCapability, deviceName: 'private microphone' },
      { ...operation, dialCapability, selector: 'AXButton:Dial' },
      { ...operation, dialCapability, url: 'facetime://+84901234567' },
      { ...operation, dialCapability, script: 'tell app' },
      { ...operation, dialCapability: '+84901234567' },
    ]) {
      const result = await request(host, LOCAL_CONCIERGE_HOST_PATHS.dial, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(forbidden),
      });
      assert.equal(result.status, 400);
      assert.deepEqual(envelope(result), { protocolVersion: 1, ok: false, error: { code: 'invalid_request' } });
    }

    const handoffRawTarget = await request(host, LOCAL_CONCIERGE_HOST_PATHS.handoff, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...operation, dialCapability, url: 'facetime://+84901234567' }),
    });
    assert.equal(handoffRawTarget.status, 400);
    assert.deepEqual(envelope(handoffRawTarget), { protocolVersion: 1, ok: false, error: { code: 'invalid_request' } });

    const hangupPurpose = await request(host, LOCAL_CONCIERGE_HOST_PATHS.hangup, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...operation, purpose: 'reservation' }),
    });
    assert.equal(hangupPurpose.status, 400);
    assert.deepEqual(envelope(hangupPurpose), { protocolVersion: 1, ok: false, error: { code: 'invalid_request' } });

    const reconcileReason = await request(host, LOCAL_CONCIERGE_HOST_PATHS.reconcile, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...operation, reason: 'cleanup' }),
    });
    assert.equal(reconcileReason.status, 400);
    assert.deepEqual(envelope(reconcileReason), { protocolVersion: 1, ok: false, error: { code: 'invalid_request' } });

    assert.deepEqual(controller.calls, []);
  } finally {
    await host.close();
  }
});

test('host accepts Windows automated readiness with accessibility not applicable', async () => {
  const controller = fakeController();
  controller.readiness = async () => automatedWindowsReadiness();
  controller.selfTest = async () => automatedWindowsReadiness();
  const host = await startLocalConciergeHost({ controller, token });
  try {
    const response = await request(host, LOCAL_CONCIERGE_HOST_PATHS.readiness);
    assert.equal(response.status, 200, response.text);
    assert.equal(envelope(response).result.readyForAutomated, true);
    assert.equal(envelope(response).result.readyForDial, true);
  } finally {
    await host.close();
  }
});

test('controller errors and malformed controller results are sanitized without target details', async () => {
  const controller = fakeController();
  controller.dial = async () => {
    throw new Error('FaceTime cannot reach +84901234567 on Jamie\'s private iPhone');
  };
  const host = await startLocalConciergeHost({ controller, token });
  try {
    const error = await request(host, LOCAL_CONCIERGE_HOST_PATHS.dial, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...operation, dialCapability }),
    });
    assert.equal(error.status, 503);
    assert.deepEqual(envelope(error), { protocolVersion: 1, ok: false, error: { code: 'controller_unavailable' } });
    assert.equal(error.text.includes('+84901234567'), false);
    assert.equal(error.text.includes('FaceTime'), false);
  } finally {
    await host.close();
  }

  const malformedController = fakeController();
  malformedController.status = () => ({ ...idleStatus(), rawPhone: '+84901234567' });
  const malformedHost = await startLocalConciergeHost({ controller: malformedController, token });
  try {
    const malformed = await request(malformedHost, LOCAL_CONCIERGE_HOST_PATHS.status);
    assert.equal(malformed.status, 502);
    assert.deepEqual(envelope(malformed), { protocolVersion: 1, ok: false, error: { code: 'controller_invalid_response' } });
    assert.equal(malformed.text.includes('+84901234567'), false);
  } finally {
    await malformedHost.close();
  }
});

test('host rejects a handoff response that claims an active or blockable call', async () => {
  const controller = fakeController();
  controller.handoff = async () => ({ ...handoffDispatchedStatus(), active: true, blocksNewCalls: true });
  const host = await startLocalConciergeHost({ controller, token });
  try {
    const response = await request(host, LOCAL_CONCIERGE_HOST_PATHS.handoff, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...operation, dialCapability }),
    });
    assert.equal(response.status, 502);
    assert.deepEqual(envelope(response), { protocolVersion: 1, ok: false, error: { code: 'controller_invalid_response' } });
  } finally {
    await host.close();
  }
});

test('factory is stopped until start and cannot bind a non-loopback configuration', async () => {
  const controller = fakeController();
  const host = createLocalConciergeHost({ controller, token });
  assert.equal(host.started, false);
  assert.equal(host.url, null);
  await host.start();
  assert.equal(host.started, true);
  await host.close();
  await assert.rejects(host.start(), /closed/);
  assert.throws(() => createLocalConciergeHost({ controller: fakeController(), token: 'short' }), /token/);
  assert.throws(() => createLocalConciergeHost({ controller: fakeController(), token, port: -1 }), /port/);
});

test('authenticated Windows inbound host routes stay content-free and fixed-action-only', async () => {
  const state = {
    platform: 'windows', available: true, enabled: true, service: 'watching', readiness: 'ready', activeCall: false, callPhase: null,
  };
  const calls = [];
  const windowsInboundRuntime = {
    state: () => state,
    async enable() { calls.push(['enable']); return state; },
    async disable() { calls.push(['disable']); return { ...state, enabled: false, service: 'disabled', readiness: 'unknown' }; },
    pending() { return [{ owner: { provider: 'codex', sessionId: 'winin-host-1234' }, campaignId: 'winin-host-1234', phonePlatform: 'windows', callKind: 'windows-inbound', dialStartedAt: '2026-08-19T00:00:00.000Z', nativeConnected: false }]; },
    async reportMediaState(input) { calls.push(['media', input]); return { ...state, activeCall: true, callPhase: 'answering' }; },
    async complete(input) { calls.push(['complete', input]); return state; },
    async noteSaved(input) { calls.push(['note', input]); return state; },
    async end(input) { calls.push(['end', input]); return state; },
  };
  const host = await startLocalConciergeHost({ controller: fakeController(), windowsInboundRuntime, token });
  try {
    const read = await request(host, LOCAL_CONCIERGE_HOST_PATHS.windowsInboundState);
    assert.deepEqual(envelope(read).result, state);
    const pending = await request(host, LOCAL_CONCIERGE_HOST_PATHS.windowsInboundPending);
    assert.equal(envelope(pending).result.pending[0].callKind, 'windows-inbound');
    const media = await request(host, LOCAL_CONCIERGE_HOST_PATHS.windowsInboundMediaState, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'winin-host-1234', state: 'media_connected' }),
    });
    assert.equal(envelope(media).result.callPhase, 'answering');
    const rejected = await request(host, LOCAL_CONCIERGE_HOST_PATHS.windowsInboundMediaState, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'winin-host-1234', state: 'answer', selector: 'anything' }),
    });
    assert.equal(rejected.status, 400);
    const note = await request(host, LOCAL_CONCIERGE_HOST_PATHS.windowsInboundNoteSaved, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'winin-host-1234', noteId: '2026-08-19-1200-winin-host-1234.md' }),
    });
    assert.equal(note.status, 200);
    assert.deepEqual(calls, [
      ['media', { sessionId: 'winin-host-1234', state: 'media_connected' }],
      ['note', { sessionId: 'winin-host-1234', noteId: '2026-08-19-1200-winin-host-1234.md' }],
    ]);
  } finally { await host.close(); }
});

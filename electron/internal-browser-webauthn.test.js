'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const { createInternalBrowserWebAuthn } = require('./internal-browser-webauthn');

function appFixture({ configure } = {}) {
  const calls = [];
  return {
    app: {
      ...(configure === null ? {} : {
        configureWebAuthn(options) {
          calls.push(options);
          return configure?.(options);
        },
      }),
    },
    calls,
  };
}

function createSupported(overrides = {}) {
  const fixture = appFixture(overrides);
  const logs = [];
  const webAuthn = createInternalBrowserWebAuthn({
    app: fixture.app,
    platform: 'darwin',
    electronVersion: '45.0.0',
    isPackaged: true,
    log: (...args) => logs.push(args),
    ...overrides.controller,
  });
  return { ...fixture, logs, webAuthn };
}

test('packaged macOS Electron 45 configures platform passkeys exactly once', () => {
  const { calls, webAuthn } = createSupported();
  assert.deepEqual(calls, [{ platformPasskeys: true }]);
  assert.deepEqual(webAuthn.status(), {
    state: 'configured',
    mode: 'platform',
    qualification: 'unverified',
  });
  assert.deepEqual(webAuthn.status(), {
    state: 'configured',
    mode: 'platform',
    qualification: 'unverified',
  });
  assert.equal(calls.length, 1, 'status reads must not reconfigure global WebAuthn');
});

test('unsupported native configurations fail closed without invoking Electron', () => {
  const cases = [
    { reason: 'unsupported_platform', platform: 'win32', electronVersion: '45.0.0', isPackaged: true },
    { reason: 'unsupported_runtime', platform: 'darwin', electronVersion: '44.9.9', isPackaged: true },
    { reason: 'unpackaged', platform: 'darwin', electronVersion: '45.0.0', isPackaged: false },
  ];

  for (const entry of cases) {
    const { app, calls } = appFixture();
    const webAuthn = createInternalBrowserWebAuthn({ app, log: () => {}, ...entry });
    assert.deepEqual(webAuthn.status(), { state: 'unavailable', reason: entry.reason });
    assert.equal(calls.length, 0, entry.reason);
    const session = new EventEmitter();
    webAuthn.bindSession(session);
    assert.equal(session.listenerCount('select-webauthn-authenticator'), 0);
    assert.equal(session.listenerCount('select-webauthn-account'), 0);
  }

  const missing = appFixture({ configure: null });
  const unavailable = createInternalBrowserWebAuthn({
    app: missing.app,
    platform: 'darwin',
    electronVersion: '45.0.0',
    isPackaged: true,
    log: () => {},
  });
  assert.deepEqual(unavailable.status(), { state: 'unavailable', reason: 'api_unavailable' });
});

test('configuration errors remain unavailable and bind no session handlers', () => {
  const { app, calls } = appFixture({ configure: () => { throw new Error('fixture configure failure'); } });
  const logs = [];
  const webAuthn = createInternalBrowserWebAuthn({
    app,
    platform: 'darwin',
    electronVersion: '45.0.0',
    isPackaged: true,
    log: (...args) => logs.push(args),
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(webAuthn.status(), { state: 'unavailable', reason: 'configuration_failed' });
  const session = new EventEmitter();
  webAuthn.bindSession(session);
  assert.equal(session.listenerCount('select-webauthn-authenticator'), 0);
  assert.equal(session.listenerCount('select-webauthn-account'), 0);
  assert(logs.length >= 1, 'configuration failure should leave a bounded diagnostic');
});

test('session handlers are idempotent, prefer only platform passkeys, and cancel account selection privately', () => {
  const { logs, webAuthn } = createSupported();
  const session = new EventEmitter();
  webAuthn.bindSession(session);
  webAuthn.bindSession(session);
  assert.equal(session.listenerCount('select-webauthn-authenticator'), 1);
  assert.equal(session.listenerCount('select-webauthn-account'), 1);

  const selections = [];
  session.emit('select-webauthn-authenticator', {
    relyingPartyId: 'example.com',
    authenticators: ['touchID', 'platformPasskeys'],
  }, (selection) => selections.push(selection));
  assert.deepEqual(selections, ['platformPasskeys']);

  let unavailableCalls = 0;
  let unavailableSelection = 'not-called';
  session.emit('select-webauthn-authenticator', {
    relyingPartyId: 'example.com',
    authenticators: ['touchID'],
  }, (selection) => {
    unavailableCalls += 1;
    unavailableSelection = selection;
  });
  assert.equal(unavailableCalls, 1);
  assert.equal(unavailableSelection, null, 'the handler must never silently choose Touch ID');

  let accountCalls = 0;
  let accountSelection = 'not-called';
  session.emit('select-webauthn-account', {}, {
    relyingPartyId: 'private.example',
    accounts: [{
      credentialId: 'credential-secret',
      displayName: 'Alice Example',
      name: 'alice@example.com',
      userHandle: 'handle-secret',
    }],
  }, (selection) => {
    accountCalls += 1;
    accountSelection = selection;
  });
  assert.equal(accountCalls, 1);
  assert.equal(accountSelection, null);
  const serializedLogs = JSON.stringify(logs);
  for (const secret of ['credential-secret', 'Alice Example', 'alice@example.com', 'handle-secret']) {
    assert.equal(serializedLogs.includes(secret), false, `logs exposed ${secret}`);
  }

  webAuthn.dispose();
  webAuthn.dispose();
  assert.equal(session.listenerCount('select-webauthn-authenticator'), 0);
  assert.equal(session.listenerCount('select-webauthn-account'), 0);
});

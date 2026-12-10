'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  createMainMediaPermissionPolicy,
  registerMainMediaPermissionPolicy,
} = require('./main-media-permission-policy');

const APP_URL = 'http://localhost:3000';

function liveWebContents() {
  return { isDestroyed: () => false };
}

function checkDetails(overrides = {}) {
  return {
    isMainFrame: true,
    mediaType: 'audio',
    securityOrigin: APP_URL,
    requestingUrl: `${APP_URL}/chat`,
    ...overrides,
  };
}

function requestDetails(overrides = {}) {
  return {
    isMainFrame: true,
    requestingUrl: `${APP_URL}/chat`,
    ...overrides,
  };
}

test('allows only exact-origin audio checks from the live main renderer', () => {
  const main = liveWebContents();
  const policy = createMainMediaPermissionPolicy({
    getAppUrl: () => APP_URL,
    getMainWebContents: () => main,
  });

  assert.equal(policy.allowsPermissionCheck(main, 'media', APP_URL, checkDetails()), true);
  assert.equal(policy.allowsPermissionCheck(main, 'media', `${APP_URL}/`, checkDetails()), true);
  assert.equal(policy.allowsPermissionCheck(
    main,
    'media',
    APP_URL,
    checkDetails({ mediaType: 'unknown' }),
  ), true);

  const rejected = [
    [null, 'media', APP_URL, checkDetails()],
    [liveWebContents(), 'media', APP_URL, checkDetails()],
    [main, 'notifications', APP_URL, checkDetails()],
    [main, 'media', 'http://127.0.0.1:3000', checkDetails()],
    [main, 'media', APP_URL, checkDetails({ mediaType: 'video' })],
    [main, 'media', APP_URL, checkDetails({ isMainFrame: false })],
    [main, 'media', APP_URL, checkDetails({ securityOrigin: 'http://localhost:3001' })],
    [main, 'media', APP_URL, checkDetails({ requestingUrl: 'https://example.com/' })],
    [main, 'media', APP_URL, checkDetails({ embeddingOrigin: 'https://example.com/' })],
  ];
  for (const args of rejected) {
    assert.equal(policy.allowsPermissionCheck(...args), false);
  }
});

test('allows exact-origin audio capture and speaker selection requests only', () => {
  const main = liveWebContents();
  const policy = createMainMediaPermissionPolicy({
    getAppUrl: () => APP_URL,
    getMainWebContents: () => main,
  });

  assert.equal(policy.allowsPermissionRequest(
    main,
    'media',
    requestDetails({ mediaTypes: ['audio'], securityOrigin: APP_URL }),
  ), true);
  assert.equal(policy.allowsPermissionRequest(
    main,
    'speaker-selection',
    requestDetails(),
  ), true);

  const rejected = [
    [null, 'media', requestDetails({ mediaTypes: ['audio'] })],
    [liveWebContents(), 'media', requestDetails({ mediaTypes: ['audio'] })],
    [main, 'media', requestDetails({ mediaTypes: ['video'] })],
    [main, 'media', requestDetails({ mediaTypes: ['audio', 'video'] })],
    [main, 'media', requestDetails({ mediaTypes: ['audio', 'audio'] })],
    [main, 'media', requestDetails()],
    [main, 'speaker-selection', requestDetails({ isMainFrame: false })],
    [main, 'speaker-selection', requestDetails({ requestingUrl: 'http://127.0.0.1:3000/' })],
    [main, 'speaker-selection', requestDetails({ securityOrigin: 'https://example.com/' })],
    [main, 'notifications', requestDetails()],
  ];
  for (const args of rejected) {
    assert.equal(policy.allowsPermissionRequest(...args), false);
  }
});

test('allows the exact hidden inbound media renderer without broadening origin or contents', () => {
  const main = liveWebContents();
  const inbound = liveWebContents();
  const policy = createMainMediaPermissionPolicy({
    getAppUrl: () => APP_URL,
    getMainWebContents: () => main,
    getAllowedWebContents: () => [inbound],
  });
  assert.equal(policy.allowsPermissionRequest(
    inbound,
    'media',
    requestDetails({ requestingUrl: `${APP_URL}/local-concierge/inbound/windows/media`, securityOrigin: APP_URL, mediaTypes: ['audio'] }),
  ), true);
  assert.equal(policy.allowsPermissionRequest(
    inbound,
    'media',
    requestDetails({ requestingUrl: 'https://example.com/', securityOrigin: 'https://example.com/', mediaTypes: ['audio'] }),
  ), false);
  assert.equal(policy.allowsPermissionRequest(liveWebContents(), 'media', requestDetails({ mediaTypes: ['audio'] })), false);
});

test('fails closed for destroyed contents or invalid runtime origins', () => {
  const destroyed = { isDestroyed: () => true };
  const destroyedPolicy = createMainMediaPermissionPolicy({
    getAppUrl: () => APP_URL,
    getMainWebContents: () => destroyed,
  });
  assert.equal(destroyedPolicy.allowsPermissionCheck(
    destroyed,
    'media',
    APP_URL,
    checkDetails(),
  ), false);

  const main = liveWebContents();
  const invalidOriginPolicy = createMainMediaPermissionPolicy({
    getAppUrl: () => 'not a URL',
    getMainWebContents: () => main,
  });
  assert.equal(invalidOriginPolicy.allowsPermissionRequest(
    main,
    'speaker-selection',
    requestDetails(),
  ), false);
});

test('registers both Electron 42 permission handlers and resolves callbacks once', () => {
  const main = liveWebContents();
  const registered = {};
  const targetSession = {
    setPermissionCheckHandler(handler) {
      registered.check = handler;
    },
    setPermissionRequestHandler(handler) {
      registered.request = handler;
    },
  };
  registerMainMediaPermissionPolicy({
    targetSession,
    getAppUrl: () => APP_URL,
    getMainWebContents: () => main,
  });

  assert.equal(registered.check(main, 'media', APP_URL, checkDetails()), true);

  const decisions = [];
  registered.request(
    main,
    'speaker-selection',
    (allowed) => decisions.push(allowed),
    requestDetails(),
  );
  registered.request(
    main,
    'camera',
    (allowed) => decisions.push(allowed),
    requestDetails(),
  );
  assert.deepEqual(decisions, [true, false]);
});

function videoPolicy(main, allowed) {
  return createMainMediaPermissionPolicy({
    getAppUrl: () => APP_URL,
    getMainWebContents: () => main,
    allowsVideoCapture: () => allowed,
  });
}

test('denies video capture unless a camera lease allows it', () => {
  const main = liveWebContents();
  const none = createMainMediaPermissionPolicy({ getAppUrl: () => APP_URL, getMainWebContents: () => main });
  const denied = videoPolicy(main, false);
  for (const policy of [none, denied]) {
    assert.equal(policy.allowsPermissionCheck(main, 'media', APP_URL, checkDetails({ mediaType: 'video' })), false);
    assert.equal(policy.allowsPermissionRequest(main, 'media', requestDetails({ mediaTypes: ['video'] })), false);
  }
});

test('allows video-only capture with a lease from the exact origin main frame', () => {
  const main = liveWebContents();
  const policy = videoPolicy(main, true);
  assert.equal(policy.allowsPermissionCheck(main, 'media', APP_URL, checkDetails({ mediaType: 'video' })), true);
  assert.equal(policy.allowsPermissionRequest(main, 'media', requestDetails({ mediaTypes: ['video'] })), true);
});

test('a camera lease does not widen origin, frame or combined audio+video checks', () => {
  const main = liveWebContents();
  const policy = videoPolicy(main, true);
  assert.equal(policy.allowsPermissionCheck(main, 'media', 'http://127.0.0.1:3000', checkDetails({ mediaType: 'video' })), false);
  assert.equal(policy.allowsPermissionCheck(main, 'media', APP_URL, checkDetails({ mediaType: 'video', isMainFrame: false })), false);
  assert.equal(policy.allowsPermissionCheck(liveWebContents(), 'media', APP_URL, checkDetails({ mediaType: 'video' })), false);
  assert.equal(policy.allowsPermissionRequest(main, 'media', requestDetails({ mediaTypes: ['audio', 'video'] })), false);
  assert.equal(policy.allowsPermissionRequest(main, 'media', requestDetails({ mediaTypes: ['video'], requestingUrl: 'https://example.com/' })), false);
  assert.equal(policy.allowsPermissionRequest(liveWebContents(), 'media', requestDetails({ mediaTypes: ['video'] })), false);
});

test('a throwing lease check fails closed', () => {
  const main = liveWebContents();
  const policy = createMainMediaPermissionPolicy({
    getAppUrl: () => APP_URL,
    getMainWebContents: () => main,
    allowsVideoCapture: () => { throw new Error('boom'); },
  });
  assert.equal(policy.allowsPermissionRequest(main, 'media', requestDetails({ mediaTypes: ['video'] })), false);
});

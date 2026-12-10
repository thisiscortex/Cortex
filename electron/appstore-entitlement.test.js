'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { requireActiveAppStoreSubscription } = require('./appstore-entitlement');

test('Electron uses the cached-active server gate instead of forcing a hosted refresh', async () => {
  let requestedUrl = '';
  const status = await requireActiveAppStoreSubscription(
    () => 'http://127.0.0.1:3100',
    async (url) => {
      requestedUrl = url;
      return new Response(JSON.stringify({
        subscribed: true,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  );

  assert.equal(new URL(requestedUrl).search, '?gate=1');
  assert.equal(status.subscribed, true);
});

test('Electron preserves subscription-required and unavailable gate outcomes', async () => {
  for (const fixture of [
    {
      response: new Response(JSON.stringify({ error: 'Subscription required.', code: 'subscription_required' }), {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
      code: 'APP_STORE_SUBSCRIPTION_REQUIRED',
    },
    {
      response: new Response(JSON.stringify({ error: 'Service unavailable.', code: 'subscription_unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
      code: 'APP_STORE_SUBSCRIPTION_UNAVAILABLE',
    },
  ]) {
    await assert.rejects(
      () => requireActiveAppStoreSubscription(
        () => 'http://127.0.0.1:3100',
        async () => fixture.response,
      ),
      (error) => error?.code === fixture.code,
    );
  }
});

test('Electron identifies the app when requesting the subscription gate', async () => {
  let requestedUrl = '';
  await requireActiveAppStoreSubscription(
    () => 'http://127.0.0.1:3100',
    async (url) => {
      requestedUrl = url;
      return new Response(JSON.stringify({ subscribed: true, expiresAt: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    'w3i-auction',
  );
  assert.equal(new URL(requestedUrl).searchParams.get('appId'), 'w3i-auction');
});

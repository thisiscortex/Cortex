'use strict';

/**
 * Electron windows are reachable through preload IPC, so renderer button guards
 * alone are not an entitlement boundary. Ask the Next-owned gate immediately
 * before opening a paid product window. The gate may reuse only a recently
 * verified active entitlement; negative and unverifiable states still fail
 * closed and force a hosted check.
 */
const LOOPBACK_ATTEMPTS = 3;
const LOOPBACK_RETRY_MS = 150;
// The Next route may spend up to 12 seconds refreshing hosted subscription
// state. Keep the native timeout above that owning contract so Electron does
// not abort a valid refresh while still bounding a wedged loopback request.
const LOOPBACK_TIMEOUT_MS = 15_000;
// The gate must reach the same local Next server the workspace itself is loaded
// from. A packaged build owns the numeric loopback host directly; `next dev`
// canonicalizes Request.url to localhost, so the development renderer is served
// from that name (RENDERER_HOST in electron/main.js) and the gate has to accept
// it too — otherwise every entitlement check in development fails closed before
// it ever reaches the route. Nothing outside loopback is accepted.
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

async function fetchSubscriptionRoute(url, fetchImpl) {
  let lastError = null;
  for (let attempt = 0; attempt < LOOPBACK_ATTEMPTS; attempt += 1) {
    try {
      return await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
      });
    } catch (error) {
      lastError = error;
      console.warn(
        `[appstore-entitlement] loopback attempt ${attempt + 1}/${LOOPBACK_ATTEMPTS} failed:`,
        error instanceof Error ? error.message : String(error),
      );
      if (attempt + 1 < LOOPBACK_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, LOOPBACK_RETRY_MS));
      }
    }
  }
  throw lastError || new Error('Subscription route unavailable.');
}

async function requireActiveAppStoreSubscription(getAppUrl, fetchImpl = global.fetch, appId = null) {
  let response;
  try {
    const url = new URL('/api/appstore/subscription?gate=1', getAppUrl());
    if (url.protocol !== 'http:' || !LOOPBACK_HOSTNAMES.has(url.hostname)) throw new Error('Invalid W3I loopback origin.');
    if (typeof appId === 'string' && appId) url.searchParams.set('appId', appId);
    response = await fetchSubscriptionRoute(url.toString(), fetchImpl);
  } catch (cause) {
    console.warn(
      '[appstore-entitlement] entitlement route setup failed:',
      cause instanceof Error ? cause.message : String(cause),
    );
    const error = new Error('Could not verify W3I App Store access. Try again when the subscription service is available.');
    error.code = 'APP_STORE_SUBSCRIPTION_UNAVAILABLE';
    throw error;
  }

  const status = await response.json().catch(() => ({}));
  const expiry = status.expiresAt ? Date.parse(status.expiresAt) : null;
  const active = response.ok
    && status.subscribed === true
    && (expiry === null || (Number.isFinite(expiry) && expiry > Date.now()));
  if (!active) {
    const error = new Error(status.error || 'An active Whop subscription is required to open this App Store product.');
    error.code = status.code === 'subscription_required' || response.status === 402
      ? 'APP_STORE_SUBSCRIPTION_REQUIRED'
      : 'APP_STORE_SUBSCRIPTION_UNAVAILABLE';
    throw error;
  }
  return status;
}

module.exports = { requireActiveAppStoreSubscription };

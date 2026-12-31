/**
 * The App Store entitlement contract:
 *   - the Whop license is anchored per user, not per checkout, and a license
 *     stranded under the old STATE_DIR anchor is adopted and migrated;
 *   - a status the service could not verify is never mistaken for a verdict;
 *   - the install/open gate needs the Builder Pass (not the Cortex Pass), and a
 *     verified pass is reused instead of costing a hosted round trip per click.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-license-anchor-'));
// The exact split that stranded the license: STATE_DIR points at a checkout,
// the data dir is elsewhere.
process.env.CORTEX_PROJECT_DIR = path.join(root, 'checkout');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';
fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });

const legacy = path.join(process.env.CORTEX_PROJECT_DIR, 'appstore-subscription.json');
const canonical = path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json');

const subs = await import('../lib/appstore-subscription');
const subscriptionRoute = await import('../app/api/appstore/subscription/route');

let hostedReply: () => Response = () => new Response('unreachable', { status: 500 });
globalThis.fetch = (async () => hostedReply()) as typeof fetch;
const active = (licenseId: string) => new Response(JSON.stringify({
  ok: true,
  status: {
    configured: true, checkoutConfigured: true, subscribed: true, status: 'active',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    cancelAtPeriodEnd: false, manageUrl: 'https://whop.com/hub/cortex/', checkedAt: new Date().toISOString(),
  },
  seen: licenseId,
}), { status: 200, headers: { 'Content-Type': 'application/json' } });

// 1. No license anywhere: authoritative "not subscribed", not a soft failure.
let status = await subs.getAppStoreSubscriptionStatus({ force: true });
assert.equal(status.subscribed, false);
assert.equal(status.authoritative, true, 'a definitive missing license is authoritative');

// 2. A license stranded at the old STATE_DIR anchor is adopted and migrated.
fs.writeFileSync(legacy, JSON.stringify({ whopLicenseKey: 'C-59C6C9-6002B640-34F9D2W' }), { mode: 0o600 });
hostedReply = () => active('migrated');
status = await subs.getAppStoreSubscriptionStatus({ force: true });
assert.equal(status.subscribed, true, 'stranded license must restore access');
assert.equal(status.authoritative, true);
assert.equal(status.manageUrl, 'https://whop.com/hub/cortex/', 'verified status must preserve the hosted management URL');
assert.ok(fs.existsSync(canonical), 'license must be migrated to the data dir');
assert.equal(JSON.parse(fs.readFileSync(canonical, 'utf8')).whopLicenseKey, 'C-59C6C9-6002B640-34F9D2W');
assert.equal(fs.statSync(canonical).mode & 0o777, 0o600, 'migrated license stays owner-only');

// 3. The canonical anchor wins once both exist, and survives the checkout going away.
fs.writeFileSync(canonical, JSON.stringify({ whopLicenseKey: 'C-CANONICAL-000001' }), { mode: 0o600 });
fs.rmSync(process.env.CORTEX_PROJECT_DIR!, { recursive: true, force: true });
status = await subs.getAppStoreSubscriptionStatus({ force: true });
assert.equal(status.subscribed, true, 'entitlement must survive a vanished checkout');

// ---- App Store gate: Builder Pass verdicts, transport failures, caching ---
// The App Store is unlocked by the Builder Pass; a Cortex Pass (above) only opens Cortex.
const { getBuilderPassStatus } = await import('../lib/builder/builder-pass');
fs.writeFileSync(path.join(process.env.CORTEX_DATA_DIR!, 'builder-pass.json'), JSON.stringify({ licenseKey: 'B-BUILDER-000001' }), { mode: 0o600 });

let hostedCalls = 0;
const verdict = (valid: boolean) => () => new Response(JSON.stringify({ ok: true, valid }), { status: 200, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async () => { hostedCalls += 1; return hostedReply(); }) as typeof fetch;

// 0. A Cortex Pass alone does not unlock the App Store.
hostedReply = verdict(false);
await assert.rejects(
  () => subs.requireActiveAppStoreSubscription(),
  (error: Error & { code?: string }) => error.code === 'subscription_required',
  'a Cortex Pass alone must not unlock the App Store',
);

// 4. Unreachable service and nothing recent to reuse: fails closed, and the
//    failure stays distinguishable from "no pass".
hostedReply = () => {
  throw new TypeError('fetch failed', { cause: new Error('connect ETIMEDOUT subscription.invalid:443') });
};
const unverified = await subs.getAppStoreProStatus({ force: true });
assert.equal(unverified.subscribed, false);
assert.equal(unverified.authoritative, false, 'an unverifiable status must not read as a verdict');
await assert.rejects(
  () => subs.requireActiveAppStoreSubscription(),
  (error: Error & { code?: string }) => error.code === 'subscription_unavailable',
  'transport failure must be distinguishable from "no pass"',
);
const unavailableGate = await subscriptionRoute.GET(
  new Request('http://127.0.0.1/api/appstore/subscription?gate=1&appId=w3i-auction'),
);
assert.equal(unavailableGate.status, 503, 'an unverifiable Electron gate must fail closed');
const unavailableBody = await unavailableGate.json();
assert.equal(unavailableBody.code, 'subscription_unavailable');
assert.ok(!unavailableBody.error.includes('ETIMEDOUT'), 'raw transport details must stay out of the renderer response');
const auctionLog = fs.readFileSync(
  path.join(process.env.CORTEX_DATA_DIR!, 'logs', 'install-w3i-auction.log'),
  'utf8',
);
assert.ok(auctionLog.includes('connect ETIMEDOUT subscription.invalid:443'), 'the local app log keeps the real nested transport failure');
assert.ok(
  !fs.existsSync(path.join(process.env.CORTEX_PROJECT_DIR!, 'logs', 'install-w3i-auction.log')),
  'subscription diagnostics must not follow a development project checkout',
);

// 5. Recovery: the same key verifies again once the service is back.
hostedReply = verdict(true);
const recovered = await subs.getAppStoreProStatus({ force: true });
assert.equal(recovered.subscribed, true);
assert.equal(recovered.authoritative, true);

// 6. An active verdict is reused: repeat install/open clicks must not each cost a round trip.
await subs.requireActiveAppStoreSubscription();
const afterFirstGate = hostedCalls;
await subs.requireActiveAppStoreSubscription();
await subs.requireActiveAppStoreSubscription();
assert.equal(hostedCalls, afterFirstGate, 'repeat gate calls must reuse the verified entitlement');

// 7. Deliberate grace window: an outage shortly after a verification does not lock the user out.
hostedReply = () => new Response('gateway down', { status: 502 });
const graced = await subs.requireActiveAppStoreSubscription();
assert.equal(graced.subscribed, true, 'a recent pass must survive a transient outage');
assert.equal(hostedCalls, afterFirstGate, 'the grace path must not call the service at all');

const gateResponse = await subscriptionRoute.GET(
  new Request('http://127.0.0.1/api/appstore/subscription?gate=1'),
);
assert.equal(gateResponse.status, 200, 'the Electron-facing route must expose the cached-active gate');
assert.equal((await gateResponse.json()).subscribed, true);
assert.equal(hostedCalls, afterFirstGate, 'the Electron-facing gate must not force another hosted request');

// 8. A definitive rejection of the saved key clears the recent active verdict.
hostedReply = verdict(false);
const rejected = await subs.getAppStoreProStatus({ force: true });
assert.equal(rejected.subscribed, false);
assert.equal(rejected.authoritative, true, 'a rejected saved key is an authoritative inactive verdict');
await assert.rejects(
  () => subs.requireActiveAppStoreSubscription(),
  (error: Error & { code?: string }) => error.code === 'subscription_required',
  'a rejected saved key must not reuse the previous active verdict',
);

// 9. A negative verdict is never reused, so a fresh purchase unlocks at once.
hostedReply = verdict(false);
await assert.rejects(() => subs.requireActiveAppStoreSubscription());
const requiredGate = await subscriptionRoute.GET(
  new Request('http://127.0.0.1/api/appstore/subscription?gate=1'),
);
assert.equal(requiredGate.status, 402, 'a verified inactive Electron gate must require a subscription');
assert.equal((await requiredGate.json()).code, 'subscription_required');
const afterNegative = hostedCalls;
hostedReply = verdict(true);
const unlocked = await subs.requireActiveAppStoreSubscription();
assert.equal(unlocked.subscribed, true, 'a purchase must unlock without waiting out a cache');
assert.equal(hostedCalls, afterNegative + 1, 'a negative verdict must be re-checked, not cached');
void getBuilderPassStatus;

// 10. A Builder Pass holder with no Cortex Pass must not be locked out of the app
//     when the pass cannot be checked: the verdict is "unknown", not "no access".
const { removeBuilderPass } = await import('../lib/builder/builder-pass');
removeBuilderPass();
await subs.removeAppStoreSubscription();
fs.writeFileSync(path.join(process.env.CORTEX_DATA_DIR!, 'builder-pass.json'), JSON.stringify({ licenseKey: 'B-BUILDER-000001' }), { mode: 0o600 });
hostedReply = () => new Response('ambiguous_plan', { status: 503 });
const access = await subs.getAppStoreSubscriptionStatus({ force: true });
assert.equal(access.subscribed, false);
assert.equal(access.authoritative, false, 'an unchecked Builder Pass must not block the access gate');

fs.rmSync(root, { recursive: true, force: true });
console.log('App Store license anchor + entitlement gate verifier ok');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const productProbe = process.argv.includes('--w3i-probe') ? 'w3i' : 'cortex';
const root = fs.mkdtempSync(path.join(os.tmpdir(), `cortex-appstore-license-${productProbe}-`));
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_PROJECT_DIR = path.join(root, 'project');
process.env.APP_PRODUCT_ID = productProbe;
process.env.NEXT_PUBLIC_APP_PRODUCT_ID = productProbe;
process.env.APP_STORE_SUBSCRIPTION_URL = 'https://subscription.invalid/appstore';

const purchaseLicenseKey = 'C-PURCHASE-VALID-000001';
const capturedLicenseKey = productProbe === 'w3i' ? 'W3I-LICENSE-VALID-000001' : 'C-RESTORE-VALID-000001';
const wrongProductLicenseKey = 'WRONG-PRODUCT-000001';
const calls: Array<{ action?: string; licenseId?: string; productType?: string }> = [];

const activeStatus = {
  configured: true,
  checkoutConfigured: true,
  subscribed: true,
  status: 'active',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  cancelAtPeriodEnd: false,
  manageUrl: 'https://whop.com/billing/manage/mem_restore_1',
  checkedAt: new Date().toISOString(),
};

globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body || '{}')) as { action?: string; licenseId?: string; productType?: string };
  calls.push(body);
  if (body.productType !== productProbe) {
    return Response.json({ ok: false, error: 'invalid_product_type', message: 'Wrong product.' }, { status: 400 });
  }
  if (body.action === 'receipt') {
    return Response.json({ ok: true, licenseKey: purchaseLicenseKey, membershipId: 'mem_purchase_1', status: activeStatus });
  }
  if (body.action === 'status') {
    if (body.licenseId === wrongProductLicenseKey) {
      return Response.json({ ok: false, error: 'membership_product_mismatch', message: 'Wrong product.' }, { status: 403 });
    }
    return Response.json({ ok: true, status: activeStatus });
  }
  if (body.action === 'checkout') {
    return Response.json({ ok: true, purchaseUrl: 'https://whop.com/checkout/product', status: activeStatus });
  }
  return new Response('unexpected', { status: 500 });
}) as typeof fetch;

const subscription = await import('../lib/appstore-subscription');
const subscriptionRoute = await import('../app/api/appstore/subscription/route');
const browserRoute = await import('../app/api/internal-browser/route');
const { AGENT_INTERNAL_BROWSER_ACTIONS, internalBrowserActionDefinition } = await import('../lib/internal-browser-actions');
const whopCapture = require('../electron/whop-license-capture') as {
  captureExpression: (productId: string, rejected?: string[]) => string;
  capturePlan: (productId: string) => { openUrl: string; captureUrl: string; productTerms: string[] } | null;
  normalizeCandidate: (value: unknown) => string;
  pageOriginAllowed: (url: string, plan: { captureUrl: string }) => boolean;
  captureFrameAllowed: (url: string, plan: { captureUrl: string }) => boolean;
};

if (productProbe === 'w3i') {
  const adopted = await subscription.adoptCapturedAppStoreLicense(capturedLicenseKey);
  assert.equal(adopted.subscribed, true, 'W3I captured licenses are adopted after hosted validation');
  assert.equal(calls.at(-1)?.productType, 'w3i', 'W3I sends the W3I product discriminator');
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'), 'utf8')).whopLicenseKey,
    capturedLicenseKey,
  );
  fs.rmSync(root, { recursive: true, force: true });
  console.log('verify:appstore-purchase-restore W3I probe OK');
  process.exit(0);
}

const cortexCapturePlan = whopCapture.capturePlan('cortex');
const w3iCapturePlan = whopCapture.capturePlan('w3i');
assert.equal(cortexCapturePlan?.openUrl, 'https://whop.com/cortex-b811/exp_UVtS1YqNEhUNTC/app/');
assert.equal(cortexCapturePlan?.captureUrl, 'https://software.apps.whop.com/exp_UVtS1YqNEhUNTC/app');
assert.equal(w3iCapturePlan?.openUrl, 'https://whop.com/core/app/launch/?redirect=https%3A%2F%2Fsoftware.apps.whop.com%2Fexp_QWDizcyqJtn3pH%2Fapp');
assert.equal(w3iCapturePlan?.captureUrl, 'https://software.apps.whop.com/exp_QWDizcyqJtn3pH/app');
assert.deepEqual(w3iCapturePlan?.productTerms, ['w3i', 'web3iintelligence', 'web3intelligence', 'web3 intelligence']);
assert.equal(whopCapture.capturePlan('other'), null);
assert(cortexCapturePlan);
assert(w3iCapturePlan);
assert.equal(whopCapture.pageOriginAllowed(cortexCapturePlan.captureUrl, cortexCapturePlan), true);
assert.equal(whopCapture.pageOriginAllowed(cortexCapturePlan.openUrl, cortexCapturePlan), true);
assert.equal(whopCapture.captureFrameAllowed(cortexCapturePlan.openUrl, cortexCapturePlan), false);
assert.equal(whopCapture.captureFrameAllowed(cortexCapturePlan.captureUrl, cortexCapturePlan), true);
assert.equal(whopCapture.pageOriginAllowed(w3iCapturePlan.openUrl, cortexCapturePlan), false);
assert.equal(whopCapture.pageOriginAllowed(`${cortexCapturePlan.captureUrl}/extra`, cortexCapturePlan), false);
assert.equal(whopCapture.pageOriginAllowed(w3iCapturePlan.captureUrl, cortexCapturePlan), false);
assert.equal(whopCapture.pageOriginAllowed('https://software.apps.whop.com.evil.invalid/exp_UVtS1YqNEhUNTC/app', cortexCapturePlan), false);
assert.equal(whopCapture.normalizeCandidate(capturedLicenseKey), capturedLicenseKey);
assert.equal(whopCapture.normalizeCandidate('mem_not-a-license-123'), '');
assert.equal(whopCapture.normalizeCandidate('short'), '');
assert.match(whopCapture.captureExpression('cortex', [capturedLicenseKey]), /cortex/);
assert.match(whopCapture.captureExpression('cortex', [capturedLicenseKey]), /C-RESTORE-VALID-000001/);

const purchaseResponse = await subscriptionRoute.POST(new Request('http://127.0.0.1:3100/api/appstore/subscription', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'receipt', receiptId: 'pay_purchase_1' }),
}));
assert.equal(purchaseResponse.status, 200, 'a valid checkout receipt is adopted');
assert.equal(
  JSON.parse(fs.readFileSync(path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'), 'utf8')).whopLicenseKey,
  purchaseLicenseKey,
);
assert.equal(fs.statSync(path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json')).mode & 0o777, 0o600);
assert.equal(calls.at(-1)?.productType, 'cortex', 'receipt adoption is product-scoped');

const captureResponse = await subscriptionRoute.POST(new Request('http://127.0.0.1:3100/api/appstore/subscription', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'license', licenseId: capturedLicenseKey }),
}));
assert.equal(captureResponse.status, 200, 'a captured license is adopted after hosted validation');
assert.equal((await captureResponse.json()).subscribed, true);
assert.equal(calls.at(-1)?.licenseId, capturedLicenseKey);
assert.equal(calls.at(-1)?.productType, 'cortex', 'captured licenses are product-scoped');
assert.equal(
  JSON.parse(fs.readFileSync(path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'), 'utf8')).whopLicenseKey,
  capturedLicenseKey,
);

const rejectedResponse = await subscriptionRoute.POST(new Request('http://127.0.0.1:3100/api/appstore/subscription', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'license', licenseId: wrongProductLicenseKey }),
}));
assert.equal(rejectedResponse.status, 503, 'a wrong-product license is rejected');
assert.equal(
  JSON.parse(fs.readFileSync(path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json'), 'utf8')).whopLicenseKey,
  capturedLicenseKey,
  'rejection leaves the previously validated license untouched',
);

const unknownAction = await subscriptionRoute.POST(new Request('http://127.0.0.1:3100/api/appstore/subscription', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'restore' }),
}));
assert.equal(unknownAction.status, 400, 'an unknown subscription action must not start checkout');
const legacyCheckout = await subscriptionRoute.POST(new Request('http://127.0.0.1:3100/api/appstore/subscription', { method: 'POST' }));
assert.equal(legacyCheckout.status, 200, 'legacy empty checkout requests remain supported');

for (const action of ['start-whop-purchase-restore', 'cancel-whop-purchase-restore']) {
  assert.equal(internalBrowserActionDefinition(action)?.exposure, 'renderer');
  assert(!AGENT_INTERNAL_BROWSER_ACTIONS.includes(action), 'Cookie-driven restore stays outside agent actions');
}
for (const body of [
  { action: 'start-whop-purchase-restore', productId: 'other' },
  { action: 'start-whop-purchase-restore', productId: 'cortex', url: 'https://evil.invalid' },
  { action: 'cancel-whop-purchase-restore', restoreId: 'invalid' },
]) {
  const response = await browserRoute.POST(new Request('http://127.0.0.1:3100/api/internal-browser', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  assert.equal(response.status, 400, 'Restore commands reject arbitrary targets and invalid scopes');
}

const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--w3i-probe'], {
  cwd: process.cwd(),
  encoding: 'utf8',
  env: { ...process.env },
});
assert.equal(child.status, 0, `W3I product probe failed:\n${child.stdout}\n${child.stderr}`);

fs.rmSync(root, { recursive: true, force: true });
console.log('verify:appstore-purchase-restore OK');

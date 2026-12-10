import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const productType = process.argv[2];
if (!productType) {
  for (const product of ['cortex', 'w3i']) {
    const child = spawnSync(process.execPath, [import.meta.filename, product], {
      env: { ...process.env, APP_PRODUCT_ID: product, NEXT_PUBLIC_APP_PRODUCT_ID: product },
      stdio: 'inherit',
    });
    assert.equal(child.status, 0, `${product} billing contract failed: ${child.error || child.signal || ''}`);
  }
} else {
  assert.ok(productType === 'cortex' || productType === 'w3i');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'appstore-billing-products-'));
  process.env.CORTEX_PROJECT_DIR = path.join(root, 'project');
  process.env.CORTEX_DATA_DIR = path.join(root, 'data');
  process.env.APP_STORE_SUBSCRIPTION_URL = 'https://billing.test/subscription';
  process.env.APP_STORE_GITHUB_SOURCE_TOKEN_URL = 'https://billing.test/source-token';
  fs.mkdirSync(process.env.CORTEX_PROJECT_DIR, { recursive: true });
  const licenseFile = path.join(process.env.CORTEX_DATA_DIR, 'appstore-subscription.json');
  const licenseKey = `LICENSE-${productType.toUpperCase()}-TEST`;
  const calls: Array<Record<string, unknown>> = [];
  let checkoutFailure = false;
  const originalFetch = globalThis.fetch;
  const status = {
    configured: true, checkoutConfigured: true, subscribed: true, status: 'active',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    cancelAtPeriodEnd: false, manageUrl: null, checkedAt: new Date().toISOString(),
  };

  globalThis.fetch = (async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body);
    assert.equal(init?.method, 'POST');
    assert.equal(body.productType, productType, 'every request must retain the running product');
    if (String(url) === process.env.APP_STORE_GITHUB_SOURCE_TOKEN_URL) {
      assert.deepEqual(body, { licenseId: licenseKey, app_id: 'w3i-auction', productType });
      return Response.json({ ok: true, credential: {
        token: 'ghs_fixture_read_only_token', repositoryId: '123456',
        expiresAt: new Date(Date.now() + 300_000).toISOString(), permissions: { contents: 'read' },
      } });
    }
    assert.equal(String(url), process.env.APP_STORE_SUBSCRIPTION_URL);
    if (body.action === 'checkout') {
      assert.deepEqual(body, { action: 'checkout', productType }, 'checkout must send no display name or credential');
      if (checkoutFailure) return Response.json({
        ok: false, error: 'ambiguous_plan', message: 'Configure W3I_WHOP_PLAN_ID explicitly.',
      }, { status: 503 });
      return Response.json({ ok: true, purchaseUrl: `https://whop.com/checkout/${productType}`, status });
    }
    if (body.action === 'receipt') {
      assert.deepEqual(body, { action: 'receipt', receiptId: 'pay_test', productType });
      return Response.json({ ok: true, licenseKey, status });
    }
    assert.deepEqual(body, { action: 'status', licenseId: licenseKey, productType });
    return Response.json({ ok: true, status });
  }) as typeof fetch;

  try {
    const { GET, POST } = await import('../app/api/appstore/subscription/route');
    const { requestGitHubSourceCredential } = await import('../lib/appstore-subscription');
    // Renderer-supplied identity must not redirect the backend to another merchant.
    // The route rejects such a body outright, so the request never reaches the
    // hosted service under either merchant.
    const otherProduct = productType === 'w3i' ? 'cortex' : 'w3i';
    const rejected = await POST(new Request('http://localhost/api/appstore/subscription', {
      method: 'POST', body: JSON.stringify({ productType: otherProduct, productName: 'Ignored name' }),
    }));
    assert.equal(rejected.status, 400, 'a renderer-supplied merchant identity must be rejected');
    assert.equal(calls.length, 0, 'a rejected request must not reach the hosted service');

    const checkout = await POST(new Request('http://localhost/api/appstore/subscription', { method: 'POST' }));
    assert.equal(checkout.status, 200);
    assert.equal((await checkout.json()).purchaseUrl, `https://whop.com/checkout/${productType}`);

    const receipt = await POST(new Request('http://localhost/api/appstore/subscription', {
      method: 'POST', body: JSON.stringify({ action: 'receipt', receiptId: 'pay_test', productType: otherProduct }),
    }));
    assert.equal(receipt.status, 200);
    const publicReceipt = await receipt.json();
    assert.equal(publicReceipt.subscribed, true);
    assert.equal('licenseKey' in publicReceipt, false, 'the renderer must not receive the saved license');
    assert.equal(JSON.parse(fs.readFileSync(licenseFile, 'utf8')).whopLicenseKey, licenseKey);
    assert.equal(fs.statSync(licenseFile).mode & 0o777, 0o600);

    const refreshed = await GET(new Request('http://localhost/api/appstore/subscription?refresh=1'));
    assert.equal(refreshed.status, 200);
    assert.equal((await refreshed.json()).subscribed, true);
    // A W3I app ID must not implicitly switch a Cortex host's billing identity.
    const credential = await requestGitHubSourceCredential('w3i-auction');
    assert.deepEqual(credential.permissions, { contents: 'read' });
    assert.equal(calls.length, 4, 'checkout, receipt, fresh status, and source authorization must all run');

    checkoutFailure = true;
    const failed = await POST(new Request('http://localhost/api/appstore/subscription', { method: 'POST' }));
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).error, 'Configure W3I_WHOP_PLAN_ID explicitly.');
    assert.equal(calls.length, 5, 'a merchant configuration failure must not retry against another product');
    console.log(`${productType}: checkout, receipt, status, source authorization, and merchant isolation passed`);
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

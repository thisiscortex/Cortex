#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-usage-dashboard-loading-'));
const quotaRouteSource = fs.readFileSync('app/api/usage/quota/route.ts', 'utf8');
assert.match(quotaRouteSource, /getUsageScanSnapshot/,
  'Dashboard quota route must read the published transcript snapshot without starting a scan');
assert.doesNotMatch(quotaRouteSource, /getUsageScanState/,
  'Dashboard quota route must not own transcript scan start or refresh');
const chrome = process.env.CORTEX_TEST_CHROME
  || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find(fs.existsSync);
assert(chrome, 'Set CORTEX_TEST_CHROME to a Chromium executable.');

const tokenBuckets = { input: 10, output: 2, cacheRead: 3, cacheWrite: 0, total: 15 };
const summary = (from, to, scanning) => ({
  range: { from, to },
  totals: { costUsd: 0.01, unpricedTokens: 0, tokens: tokenBuckets, sessions: 1, projects: 1 },
  series: [],
  rows: [],
  ...(scanning ? { scanning } : {}),
});
const windowQuota = (usedPercent) => ({ usedPercent, windowMinutes: 300, resetsAt: 1_800_000_000 });
const quota = {
  codex: { codex: { source: 'live', asOf: '2026-10-26T00:00:00.000Z', primary: windowQuota(10) } },
  claude: { claude: { source: 'live', asOf: '2026-10-26T00:00:00.000Z', primary: windowQuota(20) } },
  antigravity: { antigravity: { source: 'live', asOf: '2026-10-26T00:00:00.000Z', additionalLimits: [] } },
};

let browser;
let server;
try {
  const build = await Bun.build({
    entrypoints: ['scripts/usage-dashboard/renderer.tsx'],
    outdir: scratch,
    target: 'browser',
    format: 'esm',
  });
  assert.equal(build.success, true, build.logs.map(String).join('\n'));
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/favicon.ico') return new Response(null, { status: 204 });
      if (pathname === '/') return new Response(
        '<!doctype html><div id="fixture"></div><script type="module" src="/renderer.js"></script>',
        { headers: { 'Content-Type': 'text/html' } },
      );
      return new Response(Bun.file(path.join(scratch, path.basename(pathname))));
    },
  });

  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  const requests = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route('**/api/usage/**', (route) => {
    const url = new URL(route.request().url());
    requests.push({
      at: performance.now(),
      handled: false,
      kind: url.pathname.endsWith('/summary') ? 'summary' : 'quota',
      provider: url.searchParams.get('provider'),
      route,
      url,
    });
  });
  await page.goto(server.url.href);
  await page.waitForFunction(() => !!window.usageDashboardHarness);
  await page.clock.install();

  const waitFor = async (test, label, timeoutMs = 3_000) => {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      const value = await test();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail(`${label}; requests=${requests.map((item) => `${item.kind}:${item.provider || '-'}`).join(',')}`);
  };
  const pending = (kind, provider = null) => requests.filter((item) => !item.handled
    && item.kind === kind && (provider === null || item.provider === provider));
  const fulfill = async (item, body) => {
    assert(item && !item.handled, 'Expected an unhandled request');
    item.handled = true;
    await item.route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  };
  const read = () => page.evaluate(() => window.usageDashboardHarness.snapshot());

  await page.evaluate(() => window.usageDashboardHarness.render({ open: true }));
  await waitFor(() => requests.length === 4, 'Summary and three quota requests were not dispatched together');
  assert.deepEqual(requests.map((item) => `${item.kind}:${item.provider || '-'}`).sort(), [
    'quota:antigravity', 'quota:claude', 'quota:codex', 'summary:-',
  ]);
  assert.ok(Math.max(...requests.map((item) => item.at)) - Math.min(...requests.map((item) => item.at)) < 100,
    'Dashboard requests were serialized instead of dispatched independently');

  await fulfill(pending('summary')[0], summary('2026-10-01', '2026-10-07', { pct: 10, processed: 1, total: 10 }));
  await waitFor(async () => (await read()).summary?.scanning?.pct === 10, 'Summary did not render while quota was pending');
  assert.equal((await read()).quota, null);

  await fulfill(pending('quota', 'codex')[0], {
    ...quota.codex,
    scanning: { pct: 90, processed: 9, total: 10 },
  });
  await waitFor(async () => !!(await read()).quota?.codex, 'Codex quota did not settle independently');
  assert.equal((await read()).quota?.claude, undefined);
  assert.equal((await read()).summary?.scanning?.pct, 10, 'Quota response mutated summary scan state');

  await fulfill(pending('quota', 'claude')[0], quota.claude);
  await waitFor(async () => !!(await read()).quota?.claude, 'Claude quota did not settle independently');
  assert.equal((await read()).quota?.antigravity, undefined);
  assert.equal(pending('quota', 'antigravity').length, 1, 'Slow Antigravity request was not kept independent');

  await page.clock.runFor(1_000);
  await waitFor(() => requests.filter((item) => item.kind === 'summary').length === 2, 'Summary scan poll did not run');
  await fulfill(pending('summary')[0], summary('2026-10-01', '2026-10-07'));
  await waitFor(async () => !(await read()).summary?.scanning, 'Summary scan did not settle');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(requests.filter((item) => item.kind === 'quota').length, 3,
    'Summary scan completion refetched quota');

  await page.evaluate(() => window.usageDashboardHarness.render({ from: '2026-10-08', to: '2026-10-14' }));
  await waitFor(() => requests.filter((item) => item.kind === 'summary').length === 3, 'Range change did not refetch summary');
  assert.equal(requests.filter((item) => item.kind === 'quota').length, 3, 'Range change refetched quota');
  await fulfill(pending('summary')[0], summary('2026-10-08', '2026-10-14'));
  await waitFor(async () => (await read()).summary?.range?.from === '2026-10-08', 'Range summary did not settle');

  await page.evaluate(() => window.usageDashboardHarness.render({ from: '2026-10-15', to: '2026-10-21' }));
  await waitFor(() => requests.filter((item) => item.kind === 'summary').length === 4, 'Late-response summary fixture missing');
  const lateSummary = pending('summary')[0];
  const lateAntigravity = pending('quota', 'antigravity')[0];
  const historyBeforeUnmount = await page.evaluate(() => window.usageDashboardHarness.history.length);
  await page.evaluate(() => window.usageDashboardHarness.unmount());
  await Promise.allSettled([
    fulfill(lateSummary, summary('2026-10-15', '2026-10-21')),
    fulfill(lateAntigravity, quota.antigravity),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await page.evaluate(() => window.usageDashboardHarness.history.length), historyBeforeUnmount,
    'Late response updated state after unmount');
  assert.deepEqual(pageErrors, []);

  console.log('Usage dashboard loading: summary/provider independence, scan isolation, range ownership and abort fencing passed.');
} finally {
  await browser?.close();
  server?.stop(true);
  fs.rmSync(scratch, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-composer-quota-'));
const chrome = process.env.CORTEX_TEST_CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((candidate) => fs.existsSync(candidate));
assert(chrome, 'Set CORTEX_TEST_CHROME to a Chromium executable.');
let browser;
let server;
try {
  const result = await Bun.build({
    entrypoints: ['scripts/composer-quota/renderer.tsx'],
    outdir: scratch, target: 'browser', format: 'esm',
    // This standalone browser fixture runs without Next's public env injection.
    banner: 'globalThis.process ??= {env: {NODE_ENV: "development", NEXT_PUBLIC_APP_PRODUCT_ID: "cortex"}};',
    define: { 'process.env.NEXT_PUBLIC_API_URL': '""' },
  });
  assert.equal(result.success, true, result.logs.map(String).join('\n'));
  const css = result.outputs.find((output) => output.path.endsWith('.css'));
  assert(css, 'Quota CSS module was not emitted');
  fs.writeFileSync(path.join(scratch, 'globals.css'), fs.readFileSync('app/globals.css', 'utf8').replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, ''));
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    const file = new URL(req.url).pathname;
    if (file === '/') return new Response(`<!doctype html><html><head><link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/${path.basename(css.path)}"></head><body><div id="fixture" style="width:100%;min-width:0"></div><script type="module" src="/renderer.js"></script></body></html>`, { headers: { 'Content-Type': 'text/html' } });
    return new Response(Bun.file(path.join(scratch, path.basename(file))));
  } });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 1100 } });
  await page.addInitScript(() => {
    const listeners = new Set(), pending = new Set();
    window.popupContinueTest = { results: [], emit(request) { pending.add(request.requestId); for (const listener of listeners) listener(request); } };
    window.claudeSessions = { chatPopup: {
      onContinueRequest(callback) { listeners.add(callback); return () => listeners.delete(callback); },
      async continueActive(id) { return pending.has(id); },
      async resolveContinue(id, result) { pending.delete(id); window.popupContinueTest.results.push({ id, ...result }); return true; },
    } };
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && /maximum update|hooks|intl|unmounted/i.test(message.text())) errors.push(message.text()); });
  const requests = [];
  let pending = null;
  let holdCodex = false;
  let failure = false;
  let metaWindows = false;
  let metaObservedAt = null;
  let codexRemaining = 68, claudeRemaining = 87, bannerScenario = false, staleCodex = false, bannerResetAt = 0;
  const signedIn = new Set(), authRequests = [];
  const loginRequests = [];
  const continuationExports = [];
  let sourceActive = false, exportFailure = false, holdExport = false, releaseExport = null;
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const auth = /^\/api\/(claude|codex|antigravity|grok|kimi)-cli\/status$/.exec(url.pathname);
    if (auth) { authRequests.push(auth[1]); return route.fulfill({ json: { installed: true, loggedIn: signedIn.has(auth[1]) } }); }
    const login = /^\/api\/(claude|codex|antigravity|grok|kimi)-cli\/login$/.exec(url.pathname);
    if (login) {
      if (route.request().method() === 'POST') loginRequests.push(login[1]);
      return route.fulfill({ json: { id: `login-${login[1]}`, status: 'running', browserMode: 'internal', loginUrl: `https://login.example.test/${login[1]}` } });
    }
    if (url.pathname === '/api/meta-model-api/status') { authRequests.push('meta'); return route.fulfill({ json: { enabled: false, configured: false } }); }
    if (url.pathname.includes('/api/session/') && url.pathname.endsWith('/export')) {
      continuationExports.push(url.href);
      if (holdExport) await new Promise((resolve) => { releaseExport = resolve; });
      if (exportFailure) return route.fulfill({ status: 500, json: { error: 'Could not export the fixture.' } });
      return route.fulfill({ body: '{"role":"user","text":"previous request"}\n{"role":"assistant","text":"previous answer"}\n',
        contentType: 'application/x-ndjson', headers: { 'content-disposition': 'attachment; filename="source-history.jsonl"' } }).catch(() => {});
    }
    if (url.pathname.startsWith('/api/session/')) return route.fulfill({ json: url.searchParams.get('runtime') === '1'
      ? { activeTurn: sourceActive } : { cwd: '/exact/session/folder', settings: {} } });
    if (!url.pathname.endsWith('/usage/quota/live')) return route.fulfill({ json: {} });
    const provider = url.searchParams.get('provider');
    requests.push(provider);
    if (holdCodex && provider === 'codex') await new Promise((resolve) => { pending = resolve; });
    if (failure) return route.abort('failed');
    const now = await page.evaluate(() => Date.now()).catch(() => Date.now());
    if (provider === 'meta' && !metaWindows) return route.fulfill({ json: { provider, quota: null } });
    if (provider === 'meta') metaObservedAt ??= now;
    const window = (remaining, minutes) => ({ usedPercent: 100 - remaining, windowMinutes: minutes, resetsAt: bannerScenario ? bannerResetAt : now / 1000 + 9000 });
    await route.fulfill({ json: { provider, quota: { asOf: new Date(provider === 'meta' ? metaObservedAt : provider === 'codex' && staleCodex ? now - 120000 : now).toISOString(), primary: window(provider === 'codex' ? codexRemaining : claudeRemaining, 300), secondary: window(42, 10080),
      additionalLimits: provider === 'codex' ? [{ limitId: 'codex_bengalfox', timestamp: new Date(now).toISOString(), primary: window(8, 300) }] : undefined,
    } } }).catch(() => {});
  });
  await page.goto(server.url.href);
  await page.waitForFunction(() => !!window.quotaHarness);
  await page.clock.install();
  const render = async (options) => { await page.evaluate((value) => window.quotaHarness.render(value), options); await page.clock.runFor(100); };
  const quota = page.locator('[data-composer-quota]');
  const trigger = quota.locator('button[aria-haspopup="dialog"]');

  await render({ copies: 2 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-composer-quota]')].every((element) => element.textContent.includes('68%')));
  assert.equal(requests.length, 1, 'Two Strict Mode composers share a provider request');
  await page.clock.runFor(30_100);
  await page.waitForFunction(() => document.querySelector('[data-composer-quota]')?.textContent.includes('68%'));
  assert.equal(requests.length, 2, 'The mounted hook polls at 30 seconds');
  await page.evaluate(() => window.quotaHarness.visibility(false));
  await page.clock.runFor(180_000);
  assert.equal(requests.length, 2, 'Hidden document does not poll');
  await page.evaluate(() => window.quotaHarness.visibility(true));
  await page.clock.runFor(100);
  await page.waitForFunction(() => document.querySelector('[data-composer-quota]')?.textContent.includes('68%'));
  assert.equal(requests.length, 3, 'Visibility return refreshes stale data once');
  await page.evaluate(() => window.quotaHarness.online(false));
  await page.clock.runFor(60_000);
  assert.equal(requests.length, 3, 'Offline document does not poll');
  await page.evaluate(() => window.quotaHarness.online(true));
  await page.clock.runFor(100);
  for (let i = 0; requests.length < 4 && i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await page.clock.runFor(50);
  }
  assert.equal(requests.length, 4);
  await page.evaluate(() => { document.getElementById('fixture').style.display = 'none'; });
  await page.clock.runFor(100);
  const beforeHiddenComposer = requests.length;
  await page.clock.runFor(60_000);
  assert.equal(requests.length, beforeHiddenComposer, 'A hidden composer unsubscribes even in a visible document');
  await page.evaluate(() => { document.getElementById('fixture').style.display = ''; });
  // IntersectionObserver is delivered on a real rendering step, independently
  // of the virtual timer clock. Let that step subscribe before advancing timers.
  for (let i = 0; requests.length === beforeHiddenComposer && i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    await page.clock.runFor(50);
  }
  assert.equal(requests.length, beforeHiddenComposer + 1);

  await render({ provider: 'claude', model: 'claude-sonnet-5' });
  await page.waitForFunction(() => document.querySelector('[data-composer-quota]')?.textContent.includes('87%'));
  assert.equal(await quota.getAttribute('data-composer-quota'), 'claude');
  const beforeUnsupported = requests.length;
  await render({ provider: 'codex', model: 'chatgpt-web/gpt-6-sol' });
  assert.equal(await quota.count(), 0);
  await page.clock.runFor(90_000);
  assert.equal(requests.length, beforeUnsupported, 'Unsupported models neither display nor poll Codex account quota');
  holdCodex = true;
  await render({ provider: 'codex' });
  for (let i = 0; !pending && i < 100; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert(pending, 'The Codex request must be in flight before switching providers');
  await render({ provider: 'claude', model: 'claude-sonnet-5' });
  pending?.(); holdCodex = false;
  await page.clock.runFor(100);
  await page.waitForFunction(() => document.querySelector('[data-composer-quota]')?.textContent.includes('87%'));
  assert.equal(await quota.getAttribute('data-composer-quota'), 'claude', 'Late Codex completion cannot update a Claude composer');

  await render({ model: 'gpt-5.3-codex-spark' });
  await page.waitForFunction(() => document.querySelector('[data-composer-quota] button[aria-haspopup="dialog"]')?.getAttribute('data-tone') === 'danger');
  assert.equal(await trigger.getAttribute('data-tone'), 'danger');
  await trigger.click();
  assert.equal(await quota.locator('[role="progressbar"]').getAttribute('aria-valuenow'), '8');
  await page.keyboard.press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
  failure = true;
  await page.clock.runFor(30_100);
  await page.waitForFunction(() => document.querySelector('[data-composer-quota] button[aria-haspopup="dialog"]')?.getAttribute('aria-label')?.includes('Outdated'));
  assert.equal((await quota.textContent()).includes('Outdated'), false, 'The footer omits the visible Outdated badge');
  assert.equal(await trigger.getAttribute('data-tone'), 'normal', 'Failed reads show stale values without a live danger signal');
  failure = false;
  const beforeTurnEnd = requests.length;
  await render({ model: 'gpt-5.3-codex-spark', responding: true });
  await render({ model: 'gpt-5.3-codex-spark', responding: false });
  assert.equal(requests.length, beforeTurnEnd, 'Turn-end hook respects the last-read TTL');
  await page.clock.runFor(30_100);
  await page.waitForFunction(() => document.querySelector('[data-composer-quota] button[aria-haspopup="dialog"]')?.getAttribute('data-tone') === 'danger');
  assert.equal(requests.length, beforeTurnEnd + 1, 'Turn-end hook advances revalidation from failure backoff');

  // Route fulfillment precedes fetch/json consumption. Advancing the virtual
  // clock during that gap can time out the read, or schedule its next poll
  // after the clock jump. Wait for the browser-side read, including JSON, before
  // crossing another polling boundary. This instrumentation belongs to the test.
  await page.evaluate(() => {
    const originalFetch = window.fetch.bind(window);
    const reads = new Set();
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== '/api/usage/quota/live' || url.searchParams.get('provider') !== 'meta') return originalFetch(input, init);
      let finish;
      const done = new Promise((resolve) => { finish = () => { reads.delete(done); resolve(); }; });
      reads.add(done);
      return originalFetch(input, init).then((response) => {
        if (!response.ok) { finish(); return response; }
        const json = response.json.bind(response);
        response.json = () => json().finally(finish);
        return response;
      }, (error) => { finish(); throw error; });
    };
    window.settleMetaQuotaReads = async () => { while (reads.size) await Promise.all([...reads]); };
  });
  const settleMetaRead = () => page.evaluate(() => window.settleMetaQuotaReads());
  const advanceMetaPoll = async () => {
    await settleMetaRead();
    const requested = page.waitForRequest((request) => new URL(request.url()).searchParams.get('provider') === 'meta');
    await page.clock.runFor(30_100);
    await requested;
    await settleMetaRead();
  };
  const firstMetaRequest = page.waitForRequest((request) => new URL(request.url()).searchParams.get('provider') === 'meta');
  await render({ provider: 'meta', model: 'muse-spark-1.3' });
  await firstMetaRequest;
  await settleMetaRead();
  assert.equal(await quota.getAttribute('data-composer-quota'), 'meta');
  assert.equal(await trigger.count(), 0, 'API-key Meta or a fresh Muse host has no quota control');
  metaWindows = true;
  await render({ provider: 'meta', model: 'muse-spark-1.3', responding: true });
  await render({ provider: 'meta', model: 'muse-spark-1.3', responding: false });
  await advanceMetaPoll();
  await page.waitForFunction(() => document.querySelector('[data-composer-quota]')?.textContent.includes('87%'));
  assert.equal(await quota.getAttribute('data-composer-quota'), 'meta');
  assert.equal((await quota.textContent()).includes('Outdated'), false, 'New Muse observation is fresh');
  for (let poll = 0; poll < 3; poll++) await advanceMetaPoll();
  await page.waitForFunction(() => document.querySelector('[data-composer-quota] button[aria-haspopup="dialog"]')?.getAttribute('aria-label')?.includes('Outdated'));
  assert.equal((await quota.textContent()).includes('Outdated'), false, 'Muse omits the visible Outdated badge while preserving stale state');
  assert.equal(await trigger.getAttribute('data-tone'), 'normal', 'Successful polling cannot freshen an unchanged Muse observation');
  await trigger.click();
  assert.equal(await quota.locator('[role="progressbar"]').count(), 2, 'Muse shows both 5-hour and weekly windows');
  await page.screenshot({ path: '/tmp/cortex-muse-quota-stale.png' });
  await settleMetaRead();
  metaWindows = false;
  await advanceMetaPoll();
  await page.waitForFunction(() => !document.querySelector('[data-composer-quota] button[aria-haspopup="dialog"]'));
  assert.equal(await quota.locator('[role="dialog"]').count(), 0, 'Switching to API-key mode hides an open Muse quota detail');

  let layoutChecks = 0;
  for (const locale of ['en', 'vi', 'fr']) for (const theme of ['dark', 'light']) for (const scale of [1, 1.08, 1.3]) for (const width of [360, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(({ theme, scale }) => { document.documentElement.classList.toggle('theme-light', theme === 'light'); document.documentElement.style.setProperty('--font-scale', String(scale)); }, { theme, scale });
    await render({ locale });
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
    const layout = await quota.evaluate((element) => {
      const menu = element.querySelector('[role="dialog"]');
      const input = element.closest('#chat-input');
      const q = element.getBoundingClientRect(), p = menu.getBoundingClientRect(), i = input.getBoundingClientRect();
      return { fits: p.left >= i.left - 1 && p.right <= i.right + 1 && p.top >= 0 && q.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1,
        quota: q.toJSON(), popover: p.toJSON(), input: i.toJSON(), scrollWidth: document.documentElement.scrollWidth, width: innerWidth,
        overflow: [...document.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map((node) => ({ name: node.tagName, class: node.className, rect: node.getBoundingClientRect().toJSON() })) };
    });
    if (!layout.fits) await page.screenshot({ path: '/tmp/cortex-quota-layout-failure.png', fullPage: true });
    assert.equal(layout.fits, true, `Quota overflow: ${locale}/${theme}/${scale}/${width}: ${JSON.stringify(layout)}`);
    if (locale === 'vi' && theme === 'dark' && scale === 1 && width === 1100) await page.screenshot({ path: '/tmp/cortex-quota-ui.png' });
    if (locale === 'fr' && theme === 'light' && scale === 1.3 && width === 360) await page.screenshot({ path: '/tmp/cortex-quota-narrow.png' });
    layoutChecks++;
    await page.keyboard.press('Escape');
  }
  // Exercise the shipped banner with the real shared quota hook and auth checks.
  await render({ copies: 0 });
  await page.setViewportSize({ width: 1100, height: 1600 });
  bannerScenario = true; codexRemaining = 10; signedIn.add('claude'); signedIn.add('antigravity');
  bannerResetAt = await page.evaluate(() => Date.now() / 1000 + 9000);
  await page.evaluate(() => {
    const originalFetch = window.fetch.bind(window), reads = new Set();
    window.fetch = (input, init) => {
      let finish;
      const done = new Promise((resolve) => { finish = () => { reads.delete(done); resolve(); }; }); reads.add(done);
      return originalFetch(input, init).then((response) => {
        const json = response.json.bind(response), blob = response.blob.bind(response);
        response.json = () => json().finally(finish); response.blob = () => blob().finally(finish); return response;
      }, (error) => { finish(); throw error; });
    };
    window.settleBannerReads = async () => { while (reads.size) await Promise.all([...reads]); };
  });
  const settleBanner = async () => { await page.clock.runFor(100); await page.evaluate(() => window.settleBannerReads()); await page.clock.runFor(50); };
  const bannerPoll = async () => { await page.clock.runFor(30_100); await settleBanner(); };
  const waitUi = async (condition, label) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (await page.evaluate(condition)) return;
      await page.clock.runFor(50);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail(`${label}: ${await page.locator('[data-quota-switch-banner]').allTextContents()}`);
  };
  const settleAction = async () => {
    await settleBanner();
    await waitUi(() => document.querySelector('[data-quota-switch-action]')?.disabled === false, 'Switch did not settle');
  };
  const banner = page.locator('[data-quota-switch-banner]');
  const beforeCodex = requests.filter((provider) => provider === 'codex').length;
  await render({ switchAdvice: true, copies: 2 }); await bannerPoll();
  assert.equal(await banner.count(), 2, 'Main/popup-sized composers both suggest signed-in alternatives at 10%');
  assert.equal(requests.filter((provider) => provider === 'codex').length - beforeCodex, 1, 'Banner and footer share the current-provider quota request');
  assert.match(await banner.first().textContent(), /10%.*Claude/);
  assert.ok(!(await banner.first().textContent()).includes('Kimi'), 'Logged-out providers are excluded');

  await render({ switchAdvice: true }); await settleBanner();
  await banner.locator('select').selectOption('antigravity');
  assert.match(await banner.textContent(), /Antigravity/);
  const sourceExports = continuationExports.length;
  await banner.locator('button').filter({ hasText: 'Switch' }).click(); await settleAction();
  await waitUi(() => window.quotaHarness.continuations.length > 0, 'Continuation was not prepared');
  assert.ok(await page.evaluate(() => window.quotaHarness.continuations.length) > 0, `Continuation missing: ${await banner.textContent()}; exports=${JSON.stringify(continuationExports)}; debug=${JSON.stringify(await page.evaluate(() => window.quotaHarness.switchDebug))}`);
  const continued = await page.evaluate(async () => {
    const draft = window.quotaHarness.continuations.at(-1);
    return { provider: draft.provider, cwd: draft.cwd, filename: draft.transcript.name, text: await draft.transcript.text() };
  });
  assert.equal(continued.provider, 'antigravity'); assert.equal(continued.cwd, '/exact/session/folder');
  assert.equal(continued.filename, 'source-history.jsonl'); assert.match(continued.text, /previous request.*\n.*previous answer/);
  assert.equal(continuationExports.length - sourceExports, 1);
  await banner.locator('select').selectOption('claude');
  const completedCount = await page.evaluate(() => window.quotaHarness.continuations.length);
  exportFailure = true; await banner.locator('button').filter({ hasText: 'Switch' }).click(); await settleAction();
  assert.equal(await banner.locator('[role="alert"]').count(), 1);
  assert.equal(await page.evaluate(() => window.quotaHarness.continuations.length), completedCount, 'Export failure leaves the source chat unchanged'); exportFailure = false;
  sourceActive = true; await banner.locator('button').filter({ hasText: 'Switch' }).click(); await settleAction();
  assert.equal(await page.evaluate(() => window.quotaHarness.continuations.length), completedCount, 'A click-time running source is refused'); sourceActive = false;
  signedIn.delete('claude'); await banner.locator('button').filter({ hasText: 'Switch' }).click(); await settleAction();
  assert.equal(await page.evaluate(() => window.quotaHarness.continuations.length), completedCount, 'Click rechecks sign-in after the suggestion'); signedIn.add('claude');
  holdExport = true; await banner.locator('button').filter({ hasText: 'Switch' }).click(); await page.clock.runFor(100);
  assert.equal(await banner.locator('select').isDisabled(), true);
  assert.equal(await banner.locator('button').filter({ hasText: 'Preparing' }).isDisabled(), true);
  await render({ switchAdvice: true, conversationKey: 'changed-source' }); releaseExport?.(); holdExport = false; await settleBanner();
  assert.equal(await page.evaluate(() => window.quotaHarness.continuations.length), completedCount, 'Navigation fences late preparation');
  await render({ switchAdvice: true }); await settleBanner();
  await page.evaluate(() => window.popupContinueTest.emit({ requestId: 'popup-request', source: { provider: 'codex', slug: 'popup-project', sessionId: 'popup-session', title: 'Popup source' }, targetProvider: 'claude' }));
  await settleBanner();
  await waitUi(() => window.popupContinueTest.results.at(-1)?.id === 'popup-request', 'Popup continuation did not settle');
  assert.equal(await page.evaluate(() => window.popupContinueTest.results.at(-1).ok), true);
  const popupDraft = await page.evaluate(() => window.quotaHarness.continuations.at(-1));
  assert.equal(popupDraft.provider, 'claude'); assert.equal(popupDraft.sourceTitle, 'Popup source');
  await render({ switchAdvice: true, responding: true }); await settleBanner();
  assert.equal(await banner.locator('select').isDisabled(), true);
  await page.evaluate(() => window.popupContinueTest.emit({ requestId: 'popup-busy', source: { provider: 'codex', slug: 'popup-project', sessionId: 'popup-session', title: 'Popup source' }, targetProvider: 'claude' }));
  await settleBanner(); await waitUi(() => window.popupContinueTest.results.at(-1)?.id === 'popup-busy', 'Busy popup continuation did not settle'); assert.equal(await page.evaluate(() => window.popupContinueTest.results.at(-1).ok), false);
  await render({ switchAdvice: true }); await settleBanner();
  let bannerLayouts = 0;
  for (const locale of ['en', 'vi', 'fr']) for (const theme of ['dark', 'light']) for (const scale of [1, 1.08, 1.3]) for (const width of [360, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(({ theme, scale }) => { document.documentElement.classList.toggle('theme-light', theme === 'light'); document.documentElement.style.setProperty('--font-scale', String(scale)); }, { theme, scale });
    await render({ switchAdvice: true, locale });
    const layout = await banner.evaluate((notice) => {
      const rect = notice.getBoundingClientRect(), shell = notice.closest('#chat-input').querySelector('.composer-shell').getBoundingClientRect();
      return { above: rect.bottom <= shell.top, fits: rect.left >= 0 && rect.right <= innerWidth + 1 && notice.scrollWidth <= notice.clientWidth + 1 };
    });
    assert.deepEqual(layout, { above: true, fits: true }, `${locale}/${theme}/${scale}/${width}`); bannerLayouts++;
    if (locale === 'vi' && theme === 'dark' && scale === 1 && width === 1100) await page.locator('#chat-input').screenshot({ path: '/tmp/cortex-quota-switch-banner.png' });
    if (locale === 'fr' && theme === 'light' && scale === 1.3 && width === 360) await page.locator('#chat-input').screenshot({ path: '/tmp/cortex-quota-switch-banner-narrow.png' });
  }
  await banner.locator('button').last().click(); await settleBanner();
  const afterDismiss = authRequests.length;
  await bannerPoll(); assert.equal(await banner.count(), 0); assert.equal(authRequests.length, afterDismiss, 'Dismissal stops alternative probes for this reset window');
  bannerResetAt += 3600; await bannerPoll(); assert.equal(await banner.count(), 1, 'A new reset window can show a fresh suggestion');
  codexRemaining = 11; await bannerPoll(); assert.equal(await banner.count(), 0, '11% does not show the banner');
  const healthyAuthRequests = authRequests.length;
  await bannerPoll(); assert.equal(authRequests.length, healthyAuthRequests, 'Healthy quotas do not poll other accounts');
  codexRemaining = 0; await bannerPoll(); assert.match(await banner.textContent(), /0\s*%/);
  signedIn.delete('claude'); await bannerPoll(); assert.match(await banner.textContent(), /Antigravity/, 'Fallback only recommends another signed-in provider');
  signedIn.clear(); await bannerPoll();
  assert.equal(await banner.getAttribute('data-mode'), 'login', 'No signed-in alternative offers a provider login');
  assert.match(await banner.textContent(), /Connectez un autre fournisseur/);
  signedIn.add('claude'); claudeRemaining = 5; await bannerPoll();
  assert.equal(await banner.getAttribute('data-mode'), 'login', 'A low-quota connected alternative is excluded while login-capable providers remain available');
  claudeRemaining = 87; await bannerPoll(); assert.equal(await banner.count(), 1);
  staleCodex = true; await bannerPoll(); assert.equal(await banner.count(), 0, 'Outdated source quota is not a live recommendation');
  staleCodex = false; await bannerPoll(); assert.equal(await banner.count(), 1);
  failure = true; await bannerPoll(); assert.equal(await banner.count(), 0, 'A failed quota read hides the advice'); failure = false;
  signedIn.clear(); await bannerPoll();
  await banner.locator('[data-quota-switch-action]').click();
  await waitUi(() => window.quotaHarness.browserUrls.length > 0, 'Provider login did not open Cortex Browser');
  assert.deepEqual(loginRequests, ['claude'], 'One click starts the selected provider login once');
  assert.equal(await page.evaluate(() => window.quotaHarness.browserUrls.at(-1)), 'https://login.example.test/claude');
  await render({ switchAdvice: true, model: 'chatgpt-web/gpt-6-sol' }); await settleBanner(); assert.equal(await banner.count(), 0, 'Web models do not inherit CLI quota warnings');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await render({ locale: 'vi' });
  await page.evaluate(() => window.quotaHarness.unmount());
  const beforeUnmount = requests.length;
  await page.clock.runFor(300_000);
  assert.equal(requests.length, beforeUnmount, 'Unmount clears polling');
  assert.deepEqual(errors, [], 'No hook loops, unmounted updates, or missing translations');
  console.log(`Composer quota renderer passed: Strict Mode, sharing, polling, visibility, offline, provider switch, Spark, Muse, keyboard, ${layoutChecks} footer layouts; low-quota auth/filter/dismissal gates and ${bannerLayouts} banner layouts.`);
} finally {
  await browser?.close();
  server?.stop(true);
  fs.rmSync(scratch, { recursive: true, force: true });
}

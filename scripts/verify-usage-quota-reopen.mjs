// Regression: reopening Burn after the app ran for days must never show the previous
// opening's limits or countdowns measured from an old clock (a 5 h reset read as days).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-usage-reopen-'));
const chrome = process.env.CORTEX_TEST_CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find(fs.existsSync);
assert(chrome, 'Set CORTEX_TEST_CHROME to a Chromium executable.');
const HOUR = 3600_000;
const DAY = 24 * HOUR;
let browser, server;
try {
  const build = await Bun.build({ entrypoints: ['scripts/usage-view/renderer.tsx'], outdir: scratch, target: 'browser', format: 'esm' });
  assert(build.success, build.logs.map(String).join('\n'));
  const css = build.outputs.filter((out) => out.path.endsWith('.css')).map((out) => path.basename(out.path));
  fs.writeFileSync(path.join(scratch, 'globals.css'), fs.readFileSync('app/globals.css', 'utf8').replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, ''));
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    const name = new URL(req.url).pathname;
    if (name === '/') return new Response(`<!doctype html><link rel="stylesheet" href="/globals.css">${css.map((c) => `<link rel="stylesheet" href="/${c}">`).join('')}<div id="fixture"></div><script type="module" src="/renderer.js"></script>`, { headers: { 'Content-Type': 'text/html' } });
    const file = path.join(scratch, path.basename(name));
    return fs.existsSync(file) ? new Response(Bun.file(file)) : new Response(null, { status: 404 });
  } });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const start = Date.parse('2026-11-01T08:00:00Z');
  await page.clock.install({ time: start });

  // Provider replies are built from the page's (fake) clock at reply time and can be held.
  let hold = false; const held = [];
  let impossibleCodex = false;
  const quotaFor = async (provider) => {
    const now = await page.evaluate(() => Date.now());
    const window = (used, minutes, resetInMs) => ({ usedPercent: used, windowMinutes: minutes, resetsAt: Math.round((now + resetInMs) / 1000) });
    const asOf = new Date(now).toISOString();
    if (provider === 'antigravity') return { antigravity: { unavailable: true, notInstalled: true, reason: 'Fixture' } };
    if (provider === 'claude') return { claude: { asOf, stale: false, source: 'live', primary: window(10, 300, 2 * HOUR), secondary: window(40, 10080, 3 * DAY) } };
    return { codex: { asOf, stale: false, source: 'live', planType: 'plus',
      primary: window(8, 300, impossibleCodex ? 3 * DAY : 2 * HOUR), secondary: window(32, 10080, 3 * DAY) } };
  };
  await page.route('**/api/usage/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/quota')) {
      const reply = async () => route.fulfill({ json: await quotaFor(url.searchParams.get('provider')) }).catch(() => {});
      if (hold) held.push(reply); else await reply();
      return;
    }
    // Statistics are out of scope here; an error keeps the summary panel empty.
    return route.fulfill({ status: 500, json: { error: 'Fixture: statistics disabled' } });
  });
  await page.goto(server.url.href);
  await page.waitForFunction(() => !!window.usageViewFixture);

  const row = (pill, label) => page.locator('.usage-quota-block').filter({ has: page.locator(`.usage-provider-pill.${pill}`) })
    .locator('.usage-quota-row').filter({ hasText: new RegExp(`^${label}`) });
  const resetText = async (pill, label) => (await row(pill, label).locator('em').textContent())?.trim();
  const open = async () => { await page.evaluate(() => window.usageViewFixture.render(true)); };
  const close = async () => { await page.evaluate(() => window.usageViewFixture.render(false)); };

  // 1. First opening shows provider countdowns measured from now.
  await open();
  await row('codex', '5h').waitFor();
  assert.equal(await resetText('codex', '5h'), '2h 00m');
  assert.equal(await resetText('claude', '5h'), '2h 00m');
  assert.equal(await resetText('codex', 'week'), '3d 0h');

  // 2. Closed for three days while the app keeps running (the view stays mounted).
  await close();
  await page.clock.fastForward(3 * DAY);

  // 3. Reopen while the provider replies are still in flight: loading, never old values.
  hold = true;
  await open();
  await page.locator('[data-quota-loading]').first().waitFor();
  assert.equal(await page.locator('.usage-quota-row').count(), 0, 'No bar from the previous opening is shown while loading');
  assert.equal(await page.locator('[data-quota-loading]').count(), 3, 'Claude, Codex and Antigravity each show a loading state');
  assert.equal(await page.locator('[data-quota-loading][aria-busy="true"]').count(), 3);

  // 4. Replies arrive: the 5 h countdown is hours from the reopened moment, not "3d 2h".
  hold = false;
  for (const reply of held.splice(0)) await reply();
  await row('codex', '5h').waitFor();
  assert.equal(await resetText('codex', '5h'), '2h 00m', 'Reopened 5 h countdown must use the current clock');
  assert.equal(await resetText('claude', '5h'), '2h 00m');
  assert.equal(await resetText('codex', 'week'), '3d 0h');
  assert.equal(await page.locator('[data-quota-loading]').count(), 0);

  // 5. A provider value that is impossible for its window is never shown as a countdown.
  impossibleCodex = true;
  await close(); await open();
  await row('codex', '5h').waitFor();
  assert.equal(await resetText('codex', '5h'), '…', 'A 5 h window reporting a reset days away shows a pending marker');
  assert.equal(await row('codex', '5h').locator('em').getAttribute('aria-busy'), 'true');
  assert.equal(await resetText('codex', 'week'), '3d 0h', 'A plausible weekly reset is unaffected');

  assert.deepEqual(errors, []);
  console.log('Usage reopen: loading instead of previous-opening limits, countdowns from the current clock after days closed, implausible resets hidden.');
} finally {
  await browser?.close();
  server?.stop(true);
  fs.rmSync(scratch, { recursive: true, force: true });
}

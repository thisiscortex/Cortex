import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-usage-quota-ui-'));
const chrome = process.env.CORTEX_TEST_CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find(fs.existsSync);
assert(chrome, 'Set CORTEX_TEST_CHROME to a Chromium executable.');
let browser, server;
try {
  const build = await Bun.build({ entrypoints: ['scripts/usage-quota/renderer.tsx'], outdir: scratch, target: 'browser', format: 'esm' });
  assert(build.success, build.logs.map(String).join('\n'));
  const css = build.outputs.find((out) => out.path.endsWith('.css'));
  assert(css);
  fs.writeFileSync(path.join(scratch, 'globals.css'), fs.readFileSync('app/globals.css', 'utf8').replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, ''));
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
    const name = new URL(req.url).pathname;
    if (name === '/favicon.ico') return new Response(null, { status: 204 });
    return name === '/' ? new Response(`<!doctype html><link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/${path.basename(css.path)}"><div id="fixture"></div><script type="module" src="/renderer.js"></script>`, { headers: { 'Content-Type': 'text/html' } })
      : new Response(Bun.file(path.join(scratch, path.basename(name))));
  } });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.url.href);
  await page.waitForFunction(() => !!window.usageQuotaFixture);
  const asOf = new Date().toISOString();
  const windowQuota = (remaining, windowMinutes) => ({ usedPercent: 100 - remaining, windowMinutes, resetsAt: Date.now() / 1000 + 7200 });
  const groups = [{ limitId: 'Gemini', limitName: 'Gemini Models', timestamp: asOf, primary: windowQuota(100, 300), secondary: windowQuota(87, 10080) },
    { limitId: 'Third party', limitName: 'Claude and GPT models', timestamp: asOf, primary: windowQuota(30, 300), secondary: windowQuota(0, 10080) }];
  const quota = { claude: { asOf, stale: false, source: 'live', primary: windowQuota(100, 300), secondary: windowQuota(30, 10080) },
    codex: { asOf, stale: false, source: 'live', primary: windowQuota(0, 300) },
    antigravity: { asOf, stale: false, source: 'live', additionalLimits: groups } };
  const render = async (value, locale = 'en') => {
    await page.evaluate(({ value, locale }) => window.usageQuotaFixture.render(value, locale), { value, locale });
    await page.waitForTimeout(80);
  };
  for (const theme of ['dark', 'light']) for (const scale of [1, 1.08, 1.3]) for (const locale of ['en', 'vi', 'fr']) {
    await page.evaluate(({ theme, scale }) => { document.documentElement.classList.toggle('theme-light', theme === 'light'); document.documentElement.style.setProperty('--font-scale', String(scale)); }, { theme, scale });
    await page.setViewportSize({ width: 360, height: 1100 });
    await render(quota, locale);
    const agy = page.locator('[data-antigravity-quota]');
    assert.equal(await agy.getByRole('progressbar').count(), 4);
    const liveBars = page.locator('.usage-quota-track span');
    const colors = await liveBars.evaluateAll((bars) => bars.map((bar) => ({ color: getComputedStyle(bar).backgroundColor, image: getComputedStyle(bar).backgroundImage, opacity: getComputedStyle(bar).opacity })));
    assert.deepEqual(colors[3], colors[0], 'Antigravity and Claude use the same healthy remaining color');
    assert.deepEqual(colors[5], colors[1], 'Warning colors agree across providers');
    assert.deepEqual(colors[6], colors[2], 'Exhausted colors agree across providers');
    assert.equal(colors[3].image, 'none');
    assert.equal(colors[3].opacity, '1');
    assert.ok(!/Live Limits|outdated|Dernières limites/i.test(await page.locator('.usage-quota-head').allTextContents().then((texts) => texts.join(' '))), 'Quota headers omit Live/Outdated badges');
    assert.equal(await agy.getByRole('progressbar').nth(3).getAttribute('aria-valuenow'), '0');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No narrow-window horizontal overflow');
  }
  await render({ ...quota, antigravity: { ...quota.antigravity, stale: true } });
  assert.ok(!(await page.locator('[data-antigravity-quota]').innerText()).toLowerCase().includes('outdated'));
  assert.equal(await page.locator('[data-antigravity-quota]').getByRole('progressbar').first().getAttribute('aria-valuenow'), '100', 'Removing the stale badge does not clear the measured quota');
  await render({ ...quota, antigravity: { ...quota.antigravity, additionalLimits: [{ ...groups[0], primary: undefined }] } });
  assert.equal(await page.locator('[data-antigravity-quota]').getByRole('progressbar').count(), 1, 'Weekly-only quota does not invent a five-hour window');
  const failure = { unavailable: true, reason: 'Could not read Antigravity subscription limits. Run /usage in the Antigravity CLI to check your account.' };
  await render({ ...quota, antigravity: failure });
  const unknown = page.locator('[data-antigravity-quota]');
  assert.ok((await unknown.innerText()).includes(failure.reason), 'The real failure reason is visible as text');
  assert.equal(await unknown.locator('.usage-quota-track').count(), 0, 'No placeholder bars without a measurement');
  assert.ok(!/100%|rolling/i.test(await unknown.innerText()));
  await render({ ...quota, claude: { unavailable: true, authState: 'unavailable', reason: 'Could not read the active Claude subscription credential.' } });
  const claudeBlock = page.locator('.usage-quota-block').first();
  assert.ok((await claudeBlock.innerText()).includes('Could not read the active Claude subscription credential.'));
  assert.equal(await claudeBlock.locator('.usage-quota-track').count(), 0);
  await render({ ...quota, claude: { unavailable: true, notInstalled: true, reason: 'Claude CLI was not found on this machine.' }, antigravity: { unavailable: true, notInstalled: true, reason: 'Antigravity CLI was not found on this machine.' } });
  assert.equal(await page.locator('[data-antigravity-quota]').count(), 0, 'A missing Antigravity CLI hides its block');
  assert.equal(await page.locator('.usage-provider-pill.claude').count(), 0, 'A missing Claude CLI hides its block');
  assert.equal(await page.locator('.usage-quota-track').count(), 1, 'Only the installed provider draws bars');
  await render({ ...quota, claude: { unavailable: true, authState: 'reauth_required', reason: 'Not signed in to Claude. Run `claude auth login`, then refresh.' }, antigravity: { unavailable: true, reason: 'Not signed in to Antigravity. Run `agy` and sign in, then refresh.' } });
  assert.ok((await page.locator('.usage-quota-block').first().innerText()).includes('Not signed in to Claude'));
  assert.ok((await page.locator('[data-antigravity-quota]').innerText()).includes('Not signed in to Antigravity'));
  assert.equal(await page.locator('.usage-quota-block .usage-quota-track').count(), 1, 'Signed-out blocks draw no placeholder bars');
  const everyBar = await page.locator('.usage-quota-track span').evaluateAll((bars) => bars.map((bar) => getComputedStyle(bar).backgroundImage));
  assert.ok(everyBar.every((image) => image === 'none'), 'No gradient fills on any quota bar');
  assert.deepEqual(errors, []);
  console.log('Usage quota UI verified: native groups, shared remaining colors, zero/unknown/stale windows, and 18 theme/scale/locale layouts.');
} finally {
  await browser?.close();
  server?.stop(true);
  fs.rmSync(scratch, { recursive: true, force: true });
}

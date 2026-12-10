import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-auth-ui-'));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(file => fs.existsSync(file));
let server;
let browser;
try {
  execFileSync('bun', ['build', 'scripts/claude-auth/ClaudeAuthStatusFixture.tsx', '--target', 'browser', '--outdir', scratch], { stdio: 'pipe' });
  server = http.createServer((req, res) => {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<div id="root"></div><script type="module" src="/ClaudeAuthStatusFixture.js"></script>'); return; }
    const file = path.join(scratch, path.basename(req.url || ''));
    if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  await page.addInitScript(() => { window.process = { env: { NODE_ENV: 'production' } }; });
  page.on('pageerror', error => console.error(error.message));
  let authMode = 'in';
  let quotaMode = 'live';
  let lateRoute;
  let receiveLate;
  const lateReady = new Promise(resolve => { receiveLate = resolve; });
  const observedAt = new Date().toISOString();
  const quota = { source: 'live', stale: false, asOf: observedAt,
    primary: { usedPercent: 37, windowMinutes: 300, resetsAt: Math.floor(Date.now()/1000) + 3600 } };
  await page.route('**/api/claude-cli/status', async route => {
    if (authMode === 'late') { lateRoute = route; receiveLate(); return; }
    await route.fulfill({ status: authMode === 'error' ? 500 : 200, json: authMode === 'error'
      ? { loggedIn: false, error: 'Auth probe timed out' } : { loggedIn: authMode === 'in' } });
  });
  await page.route('**/api/usage/summary?*', route => route.fulfill({ json: {} }));
  await page.route('**/api/usage/quota?*', route => {
    const provider = new URL(route.request().url()).searchParams.get('provider');
    if (provider !== 'claude') return route.fulfill({ json: { [provider]: { unavailable: true, reason: 'Fixture' } } });
    return route.fulfill({ status: quotaMode === 'error' ? 500 : 200, json: quotaMode === 'error'
      ? { error: 'Temporary quota failure' } : { claude: { ...quota, ...(quotaMode === 'reauth' ? { authState: 'reauth_required', stale: true } : {}) } } });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const required = page.getByTestId('required');
  const checking = page.getByTestId('checking');
  await checking.filter({ hasText: 'false' }).waitFor();
  assert.equal(await required.textContent(), 'false');
  const claudeQuota = page.locator('.usage-quota-block').first();
  await claudeQuota.getByText('63%').waitFor();
  authMode = 'error';
  await page.evaluate(() => window.claudeAuthFixture.refresh());
  assert.equal(await required.textContent(), 'false', 'a failed probe must not falsely sign out an authenticated user');
  authMode = 'out';
  await page.evaluate(() => window.claudeAuthFixture.refresh());
  assert.equal(await required.textContent(), 'true', 'a successful logged-out status is authoritative');
  authMode = 'error';
  await page.evaluate(() => window.claudeAuthFixture.refresh());
  assert.equal(await required.textContent(), 'true', 'a failed probe must not invent a successful login either');
  authMode = 'in';
  await page.evaluate(() => window.claudeAuthFixture.refresh());
  assert.equal(await required.textContent(), 'false');

  quotaMode = 'error';
  await page.evaluate(() => window.claudeAuthFixture.refreshQuota());
  await claudeQuota.getByText('63%').waitFor();
  await page.waitForFunction(() => document.querySelector('.usage-provider-pill.claude')?.title === 'Temporary quota failure');
  assert.ok(!/Live Limits|outdated/i.test(await claudeQuota.innerText()), 'Stale values remain without a Live/Outdated badge');
  quotaMode = 'reauth';
  await page.evaluate(() => window.claudeAuthFixture.refreshQuota());
  await claudeQuota.getByText('Sign in again to refresh limits').waitFor();
  assert.equal((await claudeQuota.textContent()).includes('Signed out'), false);

  authMode = 'late';
  await page.evaluate(() => { void window.claudeAuthFixture.refresh(); });
  await page.waitForFunction(() => document.querySelector('[data-testid="checking"]').textContent === 'true');
  await page.evaluate(() => window.claudeAuthFixture.enable(false));
  await lateReady;
  await lateRoute.fulfill({ json: { loggedIn: false } });
  await checking.filter({ hasText: 'false' }).waitFor();
  assert.equal(await required.textContent(), 'false', 'a late response after switching away must not restore the sign-in card');
  console.log('Claude auth/Burn browser verification passed: transient errors, genuine logout, renewal label, stale quota and late response cleanup.');
} finally {
  await browser?.close();
  await new Promise(resolve => server ? server.close(resolve) : resolve());
  fs.rmSync(scratch, { recursive: true, force: true });
}

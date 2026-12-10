import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-login-ui-'));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
].find(file => fs.existsSync(file));
let browser;
let server;
try {
  for (const mode of ['internal', 'external']) {
    execFileSync(process.execPath, ['scripts/verify-claude-cli-login-route.mjs', mode], { stdio: 'pipe' });
  }
  const policyFile = path.join(scratch, 'claude-cli-login-browser.mjs');
  execFileSync('bun', ['build', 'lib/claude-cli-login-browser.ts', '--target', 'node', '--format', 'esm', '--outfile', policyFile], { stdio: 'pipe' });
  const { resolveClaudeCliLoginBrowserMode } = await import(pathToFileURL(policyFile).href);
  const scenarios = [
    { name: 'Windows x64', platform: 'Win32', host: { platform: 'win32', arch: 'x64' }, expected: 'external' },
    { name: 'Windows ARM64', platform: 'Win32', host: { platform: 'win32', arch: 'arm64' }, expected: 'external' },
    { name: 'Apple Silicon', platform: 'MacIntel', host: { platform: 'darwin', arch: 'arm64' }, expected: 'internal' },
    { name: 'Apple Silicon under Rosetta', platform: 'MacIntel', host: { platform: 'darwin', arch: 'x64' }, appleSilicon: true, expected: 'internal' },
    { name: 'Intel Mac', platform: 'MacIntel', host: { platform: 'darwin', arch: 'x64' }, appleSilicon: false, expected: 'external' },
    { name: 'Mac x64 probe failure', platform: 'MacIntel', host: { platform: 'darwin', arch: 'x64' }, probeFails: true, expected: 'external' },
    { name: 'Linux', platform: 'Linux x86_64', host: { platform: 'linux', arch: 'x64' }, expected: 'internal' },
  ];
  for (const scenario of scenarios) {
    let probes = 0;
    scenario.mode = await resolveClaudeCliLoginBrowserMode(scenario.host, async () => {
      probes += 1;
      if (scenario.probeFails) throw new Error('fixture sysctl failure');
      return scenario.appleSilicon;
    });
    assert.equal(scenario.mode, scenario.expected, scenario.name);
    assert.equal(probes, scenario.host.platform === 'darwin' && scenario.host.arch === 'x64' ? 1 : 0, `${scenario.name}: only x64 Macs probe hardware`);
  }
  execFileSync('bun', ['build', 'scripts/claude-cli-login-fixture.tsx', '--target', 'browser', '--outdir', scratch], { stdio: 'pipe' });
  server = http.createServer((req, res) => {
    const name = req.url === '/' ? null : path.basename(req.url);
    if (!name) {
      res.setHeader('Content-Type', 'text/html');
      res.end('<div id="root"></div><script type="module" src="/claude-cli-login-fixture.js"></script>');
    } else {
      res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript');
      res.end(fs.readFileSync(path.join(scratch, name)));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ executablePath, headless: true });
  // Browser platform strings cannot distinguish Intel from Apple Silicon.
  // Exercise the production server policy and feed its result to the card.
  const newPage = async (platform) => {
    const next = await browser.newPage();
    await next.addInitScript((value) => {
      Object.defineProperty(navigator, 'platform', { get: () => value });
      Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
    }, platform);
    return next;
  };
  for (const { name, platform, mode } of scenarios.filter(scenario => scenario.mode === 'internal')) {
    const page = await newPage(platform);
    let snapshot;
    const actions = [];
    let callback = null;
    let unhealthy = false;
    await page.addInitScript(() => {
      const external = () => {
        document.body.dataset.external = 'yes';
        throw new Error('Unexpected external launch');
      };
      window.claudeSessions = { openExternal: external };
      window.open = external;
    });
    await page.route('**/api/**', async route => {
      if (route.request().url().includes('/api/internal-browser')) {
        const callbackSnapshot = platform === 'MacIntel' ? { popups: [{ url: callback }] }
          : platform === 'Win32' ? { url: callback } : { pages: [{ url: callback }] };
        await route.fulfill({ json: unhealthy
          ? { popups: [{ url: 'about:blank', visuallyBlank: true }] }
          : callback ? callbackSnapshot : { popups: [] } });
        return;
      }
      assert(route.request().url().includes('/api/claude-cli/login'));
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        actions.push(body);
        if (body.action === 'start') snapshot = { id: String(actions.length), status: 'running', browserMode: mode, loginUrl: 'https://claude.ai/oauth/authorize?fixture=1' };
        if (body.action === 'input') snapshot = { ...snapshot, status: 'done' };
        if (body.action === 'stop') snapshot = { ...snapshot, status: 'error', error: 'Login cancelled' };
      }
      await route.fulfill({ json: snapshot });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByRole('button', { name: 'Sign in to Claude', exact: true }).click();
    await page.waitForFunction(() => document.body.dataset.opened?.startsWith('https://claude.ai/'));
    assert.equal(await page.evaluate(() => document.body.dataset.external ?? null), null, `${name}: sign-in stays in Cortex`);
    assert.equal(await page.getByRole('textbox', { name: 'Claude authorization code' }).count(), 0);
    // An ordinary provider popup close must leave the current login waiting.
    await page.waitForTimeout(1300);
    assert.equal(actions.length, 1);
    callback = 'https://platform.claude.com/oauth/code/callback?code=fixture-code&state=fixture-state';
    await page.waitForFunction(() => document.body.dataset.completed === '1');
    assert.equal(actions.at(-1).input, 'fixture-code#fixture-state');
    assert(Number(await page.evaluate(() => document.body.dataset.closed)) >= 1);
    assert.equal(await page.evaluate(() => document.body.dataset.external ?? null), null, `${name}: authorization never opens the system browser`);
    callback = null;
    await page.reload();
    unhealthy = true;
    const retryStarted = page.waitForResponse(response => {
      const request = response.request();
      return request.method() === 'POST'
        && request.url().includes('/api/claude-cli/login')
        && request.postDataJSON()?.action === 'start'
        && actions.filter(body => body.action === 'start').length === 3;
    }, { timeout: 12000 });
    await page.getByRole('button', { name: 'Sign in to Claude', exact: true }).click();
    await page.waitForFunction(() => Number(document.body.dataset.closed || 0) > 0, null, { timeout: 12000 });
    await retryStarted;
    assert(actions.some(body => body.action === 'stop' && body.reason === 'popup_unhealthy'));
    assert.equal(actions.filter(body => body.action === 'start').length, 3, 'retry once after stopping the unhealthy attempt');
    assert.equal(await page.evaluate(() => document.body.dataset.external ?? null), null, `${name}: retry stays in Cortex`);
    await page.close();
  }
  for (const { name, platform, mode } of scenarios.filter(scenario => scenario.mode === 'external')) {
    const page = await newPage(platform);
    let snapshot;
    let browserReads = 0;
    const actions = [];
    await page.addInitScript(() => {
      window.claudeSessions = { openExternal: async url => {
        const urls = JSON.parse(document.body.dataset.external || '[]');
        document.body.dataset.external = JSON.stringify([...urls, url]);
      } };
      window.open = () => { throw new Error('Native opener should be used'); };
    });
    await page.route('**/api/**', async route => {
      if (route.request().url().includes('/api/internal-browser')) {
        browserReads += 1;
        // A stale callback from another internal-browser login is never used.
        await route.fulfill({ json: { url: 'https://platform.claude.com/oauth/code/callback?code=stale&state=other' } });
        return;
      }
      assert(route.request().url().includes('/api/claude-cli/login'));
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        actions.push(body);
        if (body.action === 'start') snapshot = { id: String(actions.length), status: 'running', browserMode: mode, loginUrl: 'https://claude.ai/oauth/authorize?fixture=external' };
        if (body.action === 'input') snapshot = { ...snapshot, status: 'done' };
      }
      await route.fulfill({ json: snapshot });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByRole('button', { name: 'Sign in to Claude', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(document.body.dataset.external || '[]').length === 1);
    assert.equal(await page.evaluate(() => document.body.dataset.opened ?? null), null, `${name}: internal browser stays closed`);
    // Restart stops the current login and reopens the new URL externally.
    const firstId = snapshot.id;
    await page.getByRole('button', { name: 'Restart sign-in', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(document.body.dataset.external).length === 2);
    assert.deepEqual(actions.slice(-2).map(action => [action.action, action.id]), [['stop', firstId], ['start', undefined]], `${name}: restart stops the old login first`);
    await page.getByRole('textbox', { name: 'Claude authorization code' }).waitFor();
    const input = page.getByRole('textbox', { name: 'Claude authorization code' });
    await input.fill('  external-code#fixture-state  ');
    await page.getByRole('button', { name: 'Submit code', exact: true }).click();
    await page.waitForFunction(() => document.body.dataset.completed === '1');
    assert.equal(actions.at(-1).input, 'external-code#fixture-state');
    assert.equal(browserReads, 0, `${name}: external flow never polls internal callbacks`);
    assert.equal(await page.evaluate(() => document.body.dataset.closed ?? null), null, `${name}: external completion does not close an unrelated internal browser`);
    await page.reload();
    await page.getByRole('button', { name: 'Sign in to Claude', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(document.body.dataset.external || '[]').length === 1);
    snapshot = { ...snapshot, status: 'done' };
    await page.waitForFunction(() => document.body.dataset.completed === '1');
    assert.equal(actions.filter(action => action.action === 'input').length, 1, `${name}: CLI completion works without pasting a code`);
    assert.equal(browserReads, 0);
    await page.close();
  }
  console.log('Claude login: Apple Silicon/Rosetta/Linux internal launch and automatic callbacks; Windows and Intel Mac external launch, restart, pasted codes and CLI completion; hardware probe fallback passed.');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  fs.rmSync(scratch, { recursive: true, force: true });
}

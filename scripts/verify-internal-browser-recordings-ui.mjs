import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-browser-recordings-ui-'));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
].find((file) => fs.existsSync(file));
let browser;
let server;
try {
  execFileSync(process.platform === 'win32' ? 'bun.exe' : 'bun', [
    'build', 'scripts/internal-browser-recordings-fixture.tsx', '--target', 'browser', '--outdir', scratch,
  ], { stdio: 'pipe', windowsHide: true });
  server = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url, 'http://localhost').pathname);
    if (!name) {
      res.setHeader('Content-Type', 'text/html');
      res.end('<link rel="stylesheet" href="/internal-browser-recordings-fixture.css"><div id="root" style="height:100vh"></div><script type="module" src="/internal-browser-recordings-fixture.js"></script>');
    } else if (fs.existsSync(path.join(scratch, name))) {
      res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript');
      res.end(fs.readFileSync(path.join(scratch, name)));
    } else res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const commands = [];
  let snapshot = {
    running: true, engine: 'native', version: 1, url: 'https://example.test', title: 'Fixture',
    viewport: { width: 800, height: 600 }, contextItems: [], savedActionRecordings: [],
    recording: { active: false, actionCount: 0 }, diagnostics: {}, pages: [],
  };
  await page.route('**/api/**', async (route) => {
    if (route.request().url().includes('/api/internal-browser') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      commands.push(body);
      snapshot.version++;
      if (body.action === 'start-recording') snapshot.recording = { active: true, actionCount: 2 };
      if (body.action === 'stop-recording') {
        const now = new Date().toISOString();
        snapshot.contextItems.unshift({
          kind: 'action-recording', id: `recording-${snapshot.version}`, createdAt: now,
          startedAt: now, stoppedAt: now, actionCount: 1, summary: 'Recorded fixture click',
          actions: [{ type: 'click', timestamp: now, x: 10, y: 20 }],
        });
        snapshot.recording = { active: false, actionCount: 0 };
      }
      if (body.action === 'save-action-recording') {
        const source = snapshot.contextItems.find((item) => item.id === body.id);
        snapshot.savedActionRecordings = [{ ...source, savedAt: new Date().toISOString() }];
      }
      if (body.action === 'remove-context') snapshot.contextItems = snapshot.contextItems.filter((item) => item.id !== body.id);
      if (body.action === 'remove-saved-action-recording') snapshot.savedActionRecordings = snapshot.savedActionRecordings.filter((item) => item.id !== body.id);
    }
    await route.fulfill({ json: snapshot });
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(url);
  await page.waitForSelector('#browser-toolbar', { timeout: 5000 }).catch((error) => {
    throw new Error(`Fixture failed to mount: ${errors.join('; ')}; ${error.message}`);
  });
  await page.getByRole('button', { name: 'Show browser tools', exact: true }).click();
  await page.locator('.browser-panel-tabs button').nth(1).click();
  const recordAndStop = async () => {
    await page.getByRole('button', { name: 'Action Record', exact: true }).click();
    await page.getByRole('button', { name: /^Stop Rec/ }).click();
    await page.waitForFunction(() => document.querySelector('.browser-panel-tabs button:nth-child(2)')?.textContent?.trim().endsWith('1'));
  };
  await recordAndStop();
  const cards = page.locator('#browser-context-panel .browser-recording-card');
  assert.equal(await cards.count(), 1, 'Stop must immediately show the draft in Actions');
  await cards.getByRole('button', { name: 'Save browser action recording', exact: true }).click();
  await cards.getByText('Saved action', { exact: true }).waitFor();
  assert.equal(await cards.count(), 1, 'Save must not duplicate the Context copy');
  await cards.getByRole('button', { name: 'Remove browser recording', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.browser-panel-tabs button:nth-child(2)')?.textContent?.trim().endsWith('0'));
  assert.equal(snapshot.contextItems.length, 0, 'removal must remove the Context copy');
  assert.equal(snapshot.savedActionRecordings.length, 0);
  assert(commands.some((body) => body.action === 'remove-context'));
  assert(commands.some((body) => body.action === 'remove-saved-action-recording'));
  await recordAndStop();
  for (const locale of ['en', 'vi', 'fr']) {
    await page.goto(`${url}?locale=${locale}`);
    await page.locator('#browser-toolbar button[aria-pressed]').click();
    await page.locator('.browser-panel-tabs button').nth(1).click();
    for (const theme of ['dark', 'light']) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await page.setViewportSize({ width: 720, height: 800 });
      await cards.waitFor();
      assert.equal(await cards.count(), 1);
      assert.equal(await cards.locator('.browser-save-recording').count(), 1);
    }
  }
  assert.deepEqual(errors, []);
  console.log('Browser recording UI: Stop displays drafts, Save deduplicates, removal clears both copies; EN/VI/FR and narrow light/dark rendering passed.');
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  assert(path.resolve(scratch).startsWith(path.resolve(os.tmpdir()) + path.sep));
  fs.rmSync(scratch, { recursive: true, force: true });
}

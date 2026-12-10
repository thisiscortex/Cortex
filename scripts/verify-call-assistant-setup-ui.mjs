import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-ui-'));
assert.equal(path.dirname(path.resolve(scratch)), path.resolve(os.tmpdir()));
const build = spawnSync('bun', ['build', 'scripts/call-assistant-setup-fixture.tsx', '--target', 'browser', '--outdir', scratch], {
  cwd: repo, encoding: 'utf8', windowsHide: true,
});
assert.equal(build.status, 0, build.stderr);
fs.writeFileSync(path.join(scratch, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><title>Call Assistant setup fixture</title>
<link rel="stylesheet" href="/call-assistant-setup-fixture.css"><style>
body{margin:0;font:14px system-ui;background:#090d0f;color:#f3f6f7}html.theme-light body{background:white;color:#161616}
.appstore-btn{font:inherit;padding:8px 12px;background:transparent;color:inherit;border:1px solid currentColor;border-radius:6px;cursor:pointer}
</style></head><body><div id="root"></div><script type="module" src="/call-assistant-setup-fixture.js"></script></body></html>`);
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://127.0.0.1').pathname.slice(1) || 'index.html';
  if (!['index.html', 'call-assistant-setup-fixture.js', 'call-assistant-setup-fixture.css'].includes(name)) {
    res.writeHead(404); res.end(); return;
  }
  res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
  res.end(fs.readFileSync(path.join(scratch, name)));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const executablePath = [
  process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(candidate => candidate && fs.existsSync(candidate));
assert.ok(executablePath, 'Set CHROMIUM_PATH to a local Chromium browser for the mounted UI verifier.');
let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 360, height: 620 }, reducedMotion: 'reduce' });
  const until = (text) => page.getByText(text, { exact: true }).waitFor({ timeout: 5_000 });
  const text = () => page.locator('body').innerText();
  const check = () => page.getByRole('button', { name: 'Check reboot status', exact: true }).click();
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  await until('Restart Windows required');
  assert.equal(await page.getByRole('alert').count(), 1);
  assert.equal((await text()).includes('Restart Cortex'), false);
  assert.equal(await page.evaluate(() => window.callAssistantSetupFixture.restartCount()), 0);
  await page.evaluate(() => window.callAssistantSetupFixture.remount());
  await until('Restart Windows required');
  for (const light of [false, true]) {
    await page.evaluate(value => document.documentElement.classList.toggle('theme-light', value), light);
    for (const scale of [.8, .9, 1, 1.1, 1.2, 1.3]) {
      await page.evaluate(value => { document.body.style.zoom = String(value); }, scale);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'narrow/font-scale overflow');
    }
    await page.evaluate(() => { document.body.style.zoom = '1.2'; });
    await page.screenshot({ path: path.join(scratch, light ? 'reboot-light.png' : 'reboot-dark.png'), fullPage: true });
  }
  await page.evaluate(() => window.callAssistantSetupFixture.setState('verified'));
  await check();
  await until('Windows reboot confirmed');
  assert.equal(await page.evaluate(() => window.callAssistantSetupFixture.requests().at(-1).includes('recheckReboot=1')), true);
  await page.evaluate(() => window.callAssistantSetupFixture.setState('unknown'));
  await check();
  await until('Windows reboot could not be verified');
  assert.equal((await text()).includes('Restart Cortex'), false);
  await page.evaluate(() => window.callAssistantSetupFixture.setState('error'));
  await check();
  await until('Setup status unavailable');
  assert.equal((await text()).includes('Windows reboot confirmed'), false, 'failed checks cannot retain a ready badge');
  await page.evaluate(() => window.callAssistantSetupFixture.setState('mac'));
  await check();
  await until('Restart Cortex required');
  await page.getByRole('button', { name: 'Restart Cortex', exact: true }).click();
  await until('Restart the development launcher to finish enabling calling.');
  assert.equal(await page.evaluate(() => window.callAssistantSetupFixture.restartCount()), 1);
  await page.evaluate(() => window.callAssistantSetupFixture.setBusy(true));
  await page.locator('#root strong').waitFor({ state: 'hidden' });
  await page.evaluate(() => { window.callAssistantSetupFixture.setState('pending'); window.callAssistantSetupFixture.setBusy(false); });
  await until('Restart Windows required');
  console.log('PASS: mounted Call Assistant reboot notice, remount, recheck, failed checks, Cortex restart and light/dark/font-scale/narrow layouts.');
  console.log('Screenshots: ' + scratch);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}

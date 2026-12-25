#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const port = address.port;
  server.close();
  await once(server, 'close');
  return port;
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'accountant-session-ui-'));
const port = await freePort();
const url = `http://127.0.0.1:${port}`;
const accountId = 'legacy-default';
const groupId = '111@g.us';
const oldSession = 'old-fixture-session';
const olderSession = 'older-fixture-session';
const newSession = 'new-fixture-session';
const screenshotDir = process.env.CORTEX_ACCOUNTANT_UI_SCREENSHOT_DIR?.trim();
if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });
const screenshot = async (page, name) => {
  if (!screenshotDir) return;
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), fullPage: true });
};
const company = {
  groupId,
  slug: 'fixture-company',
  companyName: 'Fixture Company',
  provider: 'grok',
  language: 'en',
  employeePhones: [],
  reminderCron: '0 9 * * 1-5',
  reminderPrompt: 'Fixture reminder',
  respondToMentions: true,
  reportTemplateUrl: '',
};
const env = {
  ...process.env,
  NODE_ENV: 'development',
  CORTEX_PROJECT_DIR: root,
  CORTEX_DATA_DIR: root,
  CORTEX_SHARED_STATE_DIR: root,
  GROK_HOME: path.join(root, 'grok-home'),
  PORT: String(port),
};
delete env.TURBOPACK;
delete env.IS_TURBOPACK_TEST;

const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-H', '127.0.0.1', '-p', String(port)], {
  cwd: process.cwd(),
  env,
  detached: process.platform !== 'win32',
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOutput = '';
for (const stream of [server.stdout, server.stderr]) {
  stream.on('data', (chunk) => { serverOutput = `${serverOutput}${chunk}`.slice(-12_000); });
}

let browser;
try {
  let ready = false;
  for (let index = 0; index < 120; index += 1) {
    assert.equal(server.exitCode, null, `isolated dev server exited\n${serverOutput}`);
    ready = await fetch(`${url}/accountant`).then((response) => response.ok).catch(() => false);
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert(ready, `isolated dev server did not become ready\n${serverOutput}`);

  const saved = await fetch(`${url}/api/accountant`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accountId, company }),
  });
  assert.equal(saved.status, 200, await saved.text());
  const sessionsFile = path.join(root, 'sessions.json');
  fs.writeFileSync(sessionsFile, JSON.stringify({
    [groupId]: { provider: 'grok', companySlug: company.slug, sessionId: oldSession },
  }));
  const companyWorkdir = path.join(root, 'whatsapp-autoreply', 'companies', company.slug);
  const foreignWorkdir = path.join(root, 'other-company');
  fs.mkdirSync(companyWorkdir, { recursive: true });
  fs.mkdirSync(foreignWorkdir, { recursive: true });
  const writeGrokSession = (workspace, sessionId, cwd, title, updatedAt) => {
    const dir = path.join(env.GROK_HOME, 'sessions', workspace, sessionId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
      info: { id: sessionId, cwd }, updated_at: updatedAt, session_summary: title, current_model_id: 'grok-build',
    }));
  };
  writeGrokSession('fixture', oldSession, companyWorkdir, 'Current receipt thread', '2026-11-24T10:00:00.000Z');
  writeGrokSession('fixture', olderSession, companyWorkdir, 'Earlier receipt thread', '2026-11-23T10:00:00.000Z');
  writeGrokSession('other', 'foreign-session', foreignWorkdir, 'Foreign company thread', '2026-11-25T10:00:00.000Z');

  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 520, height: 820 } });
  await page.addInitScript(() => {
    window.fixtureOpened = [];
    window.claudeSessions = {
      accountant: {
        openSession: async (session) => {
          window.fixtureOpened.push(session.sessionId);
          return { opened: true };
        },
      },
    };
  });
  let patchRequests = 0;
  page.on('request', (request) => { if (request.method() === 'PATCH' && request.url().endsWith('/api/accountant')) patchRequests += 1; });
  await page.goto(`${url}/accountant`);

  const start = page.getByRole('button', { name: 'Start new conversation', exact: true });
  const open = page.getByRole('button', { name: /Open in Cortex|Open in W3I/ });
  await page.getByText('Active conversation', { exact: true }).waitFor();
  const statusLayout = await page.getByText('Active conversation', { exact: true }).locator('..').evaluate((element) => {
    const style = getComputedStyle(element);
    return { display: style.display, direction: style.flexDirection };
  });
  assert.deepEqual(statusLayout, { display: 'flex', direction: 'column' }, 'status copy must remain stacked inside the legacy panel heading');
  const primaryColors = await open.evaluate((button) => ({
    button: getComputedStyle(button).color,
    label: getComputedStyle(button.querySelector('span')).color,
  }));
  assert.equal(primaryColors.label, primaryColors.button, 'legacy panel span styles must not override the primary action label');
  const choose = page.getByRole('button', { name: 'Choose conversation', exact: true });
  await choose.click();
  const picker = page.getByRole('dialog', { name: 'Choose an existing conversation' });
  await picker.waitFor();
  await picker.getByText('Current receipt thread', { exact: true }).waitFor();
  await picker.getByText('Earlier receipt thread', { exact: true }).waitFor();
  assert.equal(await picker.getByText('Foreign company thread', { exact: true }).count(), 0, 'picker must hide another project');
  const pickerBox = await picker.boundingBox();
  assert(pickerBox && pickerBox.x >= 0 && pickerBox.x + pickerBox.width <= 520, `picker overflowed the narrow viewport: ${JSON.stringify(pickerBox)}`);
  const selectOlder = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().endsWith('/api/accountant'));
  await picker.getByRole('button', { name: /Earlier receipt thread/ }).click();
  assert.equal((await selectOlder).status(), 200);
  await page.getByText('Active conversation', { exact: true }).waitFor();
  let selectedMap = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
  assert.equal(selectedMap[groupId].sessionId, olderSession);
  assert.equal(selectedMap[groupId].previousCompanySession.sessionId, oldSession);
  await choose.click();
  const selectCurrent = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().endsWith('/api/accountant'));
  await page.getByRole('dialog', { name: 'Choose an existing conversation' }).getByRole('button', { name: /Current receipt thread/ }).click();
  assert.equal((await selectCurrent).status(), 200);
  selectedMap = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
  assert.equal(selectedMap[groupId].sessionId, oldSession);
  patchRequests = 0;
  await screenshot(page, 'active-dark');
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'Start fresh on the next message?' });
  await dialog.waitFor();
  assert.equal(patchRequests, 0, 'opening confirmation must not mutate the session map');
  const box = await dialog.boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 520, `confirmation overflowed the narrow viewport: ${JSON.stringify(box)}`);
  await page.waitForTimeout(180);
  await screenshot(page, 'confirm-dark');
  await page.evaluate(() => document.documentElement.classList.add('theme-light'));
  await page.waitForTimeout(50);
  await screenshot(page, 'confirm-light');
  await page.evaluate(() => document.documentElement.classList.remove('theme-light'));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(patchRequests, 0, 'cancelling confirmation must not mutate the session map');

  await start.click();
  const resetResponse = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.url().endsWith('/api/accountant'));
  await dialog.getByRole('button', { name: 'Queue new conversation', exact: true }).click();
  const response = await resetResponse;
  assert.equal(response.status(), 200, await response.text());
  await page.getByText('New conversation queued', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Open previous conversation' }).waitFor();
  await screenshot(page, 'pending-dark');
  const resetMap = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
  assert.equal(resetMap[groupId].sessionId, null);
  assert.equal(resetMap[groupId].previousCompanySession.sessionId, oldSession);

  resetMap[groupId].sessionId = newSession;
  const staged = `${sessionsFile}.fixture`;
  fs.writeFileSync(staged, JSON.stringify(resetMap));
  fs.renameSync(staged, sessionsFile);
  await page.reload();
  await page.getByText('Active conversation', { exact: true }).waitFor();
  await open.click();
  await page.getByRole('button', { name: 'Open previous conversation' }).click();
  assert.deepEqual(await page.evaluate(() => window.fixtureOpened), [newSession, oldSession]);

  let active = ['antigravity', 'meta'];
  await page.route('**/api/bot/auto-reply-default', (route) => route.fulfill({ json: { active } }));
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const providerSelect = page.getByLabel('Agent provider');
  await providerSelect.locator('option[value="grok"]:checked:disabled').waitFor({ state: 'attached' });
  await providerSelect.locator('option[value="meta"]:enabled').waitFor({ state: 'attached' });
  assert.deepEqual(await providerSelect.locator('option:disabled').evaluateAll((options) => options.map((o) => o.value)),
    ['claude', 'codex', 'grok']);
  assert.equal(await providerSelect.inputValue(), 'grok', 'preserve the configured provider after sign-out');
  await providerSelect.selectOption('antigravity');
  assert.equal(await providerSelect.inputValue(), 'antigravity');
  await providerSelect.selectOption('meta');
  assert.equal(await providerSelect.inputValue(), 'meta');

  active = [];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('Sign in to a provider in Cortex first.').waitFor();
  assert(await providerSelect.isDisabled());
  const saveCompany = page.getByRole('button', { name: 'Save company', exact: true });
  assert(await saveCompany.isDisabled(), 'do not save a provider that signed out');
  await page.getByRole('button', { name: 'Add company', exact: true }).click();
  assert.equal(await providerSelect.inputValue(), '');
  assert(await saveCompany.isDisabled());
  active = ['codex'];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await providerSelect.selectOption('codex');
  assert(await saveCompany.isEnabled());

  console.log('Accountant session UI verified: same-project conversation picker, real selection/reset, responsive dialogs, provider picker and current/previous open.');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closing = once(server, 'exit');
    if (process.platform === 'win32') server.kill();
    else {
      try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill(); }
    }
    await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 5_000))]);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

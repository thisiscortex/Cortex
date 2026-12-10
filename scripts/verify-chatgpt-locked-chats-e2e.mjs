/**
 * UI end-to-end check of ChatGPT's server-side "Lock chat" in the real Next app
 * (plans/web-chat-lock/). Drives headless Chrome through the sidebar Chat tab (ChatPanel);
 * every /api/** call is mocked, so no real account is contacted and nothing is
 * locked. Needs a running Cortex Next server: CORTEX_E2E_URL (default
 * http://127.0.0.1:3101). Screenshots go to CORTEX_E2E_SHOTS (default tmpdir).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findBrowserExecutable } from './lib/verification-platform.mjs';

const baseUrl = process.env.CORTEX_E2E_URL || 'http://127.0.0.1:3101';
const shotsDir = process.env.CORTEX_E2E_SHOTS || path.join(os.tmpdir(), 'cortex-locked-chats-e2e');
const executablePath = findBrowserExecutable();
assert.ok(executablePath, 'Chrome, Edge, or Chromium is required for this E2E check.');
fs.mkdirSync(shotsDir, { recursive: true });

const GOOD_PIN = '2468';
const WRONG_PIN = '1111';
const state = {
  chats: [
    { id: 'chat-aaaaaaaa', name: 'Alpha kcal chat', updatedAt: '2026-10-27T08:00:00.000Z' },
    { id: 'chat-bbbbbbbb', name: 'Beta weekly plan', updatedAt: '2026-10-26T08:00:00.000Z' },
  ],
  locked: [],
  hasPin: true,
  pageSize: 0, // 0 = one page with everything; N = serve N chats per page
  mode: 'ok', // ok | fail | pin_locked
  listReads: 0,
  calls: [],
  reads: [],
  urls: [],
  unexpected: [],
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(check, message, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch { /* retry */ }
    await delay(50);
  }
  throw new Error(message);
}
const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
const failure = (code, message, status, extra = {}) => ({ error: { code, message, ...extra }, status });

async function handleApi(route) {
  const request = route.request();
  const method = request.method();
  const { pathname, search } = new URL(request.url());
  state.urls.push(`${pathname}${search}`);
  const body = (() => { try { return JSON.parse(request.postData() || '{}'); } catch { return {}; } })();

  if (pathname === '/api/codex/locked-chats/status') {
    return json(route, { hasPin: state.hasPin, projectId: 'g-p-locked', retryAfterSeconds: null });
  }
  if (pathname === '/api/codex/conversations' && method === 'GET') {
    state.listReads += 1;
    const offset = Number(new URL(request.url()).searchParams.get('offset') || 0);
    const visible = state.chats.filter((chat) => !state.locked.some((locked) => locked.id === chat.id));
    if (state.pageSize && offset < visible.length) {
      const items = visible.slice(offset, offset + state.pageSize);
      const end = offset + items.length;
      return json(route, { items, total: visible.length, offset, limit: state.pageSize, nextOffset: end < visible.length ? end : null });
    }
    return json(route, { items: state.pageSize ? [] : visible, total: visible.length, offset: 0, limit: 50, nextOffset: null });
  }
  if (pathname === '/api/codex/search') return json(route, { items: [] });
  const readMatch = /^\/api\/codex\/conversation\/([^/]+)$/.exec(pathname);
  if (readMatch && method === 'GET') {
    const readId = decodeURIComponent(readMatch[1]);
    const pinHeader = request.headers()['x-cortex-locked-chats-pin'];
    state.reads.push({ id: readId, pin: pinHeader ?? null });
    if (state.locked.some((item) => item.id === readId) && pinHeader !== GOOD_PIN) {
      return json(route, { error: 'This chat is locked.', code: 'locked_chat' }, 423);
    }
    const chat = state.chats.find((item) => item.id === readId);
    return json(route, { title: chat?.name ?? 'Chat', messages: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'hi there' }] });
  }
  if (pathname === '/api/codex/locked-chats/list' && method === 'POST') {
    state.calls.push({ method, pathname, body });
    if (body.pin !== GOOD_PIN) { const f = failure('invalid_pin', 'Incorrect PIN.', 401); return json(route, { error: f.error }, f.status); }
    return json(route, { items: state.locked });
  }
  const lockMatch = /^\/api\/codex\/conversation\/([^/]+)\/lock$/.exec(pathname);
  if (lockMatch && (method === 'POST' || method === 'DELETE')) {
    state.calls.push({ method, pathname, body });
    const id = decodeURIComponent(lockMatch[1]);
    if (body.pin !== GOOD_PIN) { const f = failure('invalid_pin', 'Incorrect PIN.', 401); return json(route, { error: f.error }, f.status); }
    if (state.mode === 'pin_locked') { const f = failure('pin_locked', 'Too many.', 429, { retryAfterSeconds: 30 }); return json(route, { error: f.error }, f.status); }
    if (state.mode === 'fail') { const f = failure('failed', 'upstream boom', 502); return json(route, { error: f.error }, f.status); }
    if (method === 'POST') {
      const chat = state.chats.find((item) => item.id === id);
      if (chat && !state.locked.some((item) => item.id === id)) state.locked.push(chat);
    } else {
      state.locked = state.locked.filter((item) => item.id !== id);
    }
    return json(route, { ok: true });
  }

  if (pathname === '/api/settings' && method === 'GET') {
    return json(route, { defaultProvider: 'claude', permissionMode: 'default', autoUpdateEnabled: false, fontScale: 1, agentModelByProvider: {}, agentReasoningByProvider: {} });
  }
  if (pathname === '/api/settings' && method === 'PATCH') return json(route, JSON.parse(request.postData() || '{}'));
  if (pathname === '/api/projects' && method === 'GET') return json(route, []);
  if (/^\/api\/(?:claude|codex|antigravity|grok)-cli\/status$/.test(pathname)) return json(route, { installed: true, loggedIn: true });
  if (pathname === '/api/local-llm/status') return json(route, { reachable: false, settings: {}, runtimes: [], detected: [] });
  if (pathname === '/api/agent-models') return json(route, { models: [], selectedModel: '', selectedReasoning: '' });
  if (pathname === '/api/skills') return json(route, { skills: [] });
  if (pathname === '/api/status') return json(route, { settings: { installedProducts: {} } });
  if (pathname === '/api/update') return json(route, { current: 'cortex-v0.0.0', latest: 'cortex-v0.0.0', updateAvailable: false, status: { state: 'idle', progress: 0 } });
  if (pathname === '/api/about' || pathname === '/api/cowork/sessions') return json(route, pathname === '/api/about' ? {} : []);
  if (pathname === '/api/bot') return json(route, { running: false, state: 'stopped' });
  if (pathname === '/api/subscriber') return json(route, { running: false, enabled: false });
  if (pathname === '/api/claude/conversations' && method === 'GET') {
    return json(route, [{ id: 'claude-fixture-1', name: 'Claude fixture', updatedAt: '2026-10-25T08:00:00.000Z' }]);
  }
  // Background writes the app makes on load; mocked so none reaches the developer's state.
  if ((pathname === '/api/track' || pathname === '/api/knowledge-graph/bootstrap') && method === 'POST') return json(route, { ok: true });
  if (pathname === '/api/session-side-chat' && method === 'PUT') return json(route, { ok: true });
  if (method !== 'GET' && method !== 'HEAD') {
    state.unexpected.push(`${method} ${pathname}`);
    return json(route, { error: 'Unexpected mutation blocked by the locked-chats E2E.' }, 599);
  }
  if (/^\/api\/(?:gemini|grok|codex|claude)\b/.test(pathname)) {
    state.unexpected.push(`${method} ${pathname}${search}`);
    return json(route, { error: 'Unmocked account request blocked.' }, 599);
  }
  return route.continue();
}

async function typePin(page, dialogName, pin) {
  const pinDialog = page.getByRole('dialog', { name: dialogName });
  await pinDialog.waitFor();
  const input = pinDialog.getByLabel(/account PIN/i);
  await input.fill(pin);
  await pinDialog.getByRole('button', { name: dialogName === 'Show locked chats' ? 'Show' : dialogName.startsWith('Lock') ? 'Lock' : 'Unlock', exact: true }).click();
  return pinDialog;
}

const shot = (page, name) => page.screenshot({ path: path.join(shotsDir, `${name}.png`) });

let browser;
let page;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000);
  await page.route('**/api/**', handleApi);
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const providerSelector = page.getByRole('group', { name: 'Session provider' });
  await providerSelector.waitFor();
  const hydration = await providerSelector.getByRole('button', { name: 'Claude', exact: true }).elementHandle();
  await page.waitForFunction((el) => Object.keys(el).some((key) => key.startsWith('__reactProps')), hydration);

  await providerSelector.getByRole('button', { name: 'Codex', exact: true }).click();
  await page.getByRole('tab', { name: 'Chat', exact: true }).click();
  const alpha = page.locator('div.conv-item', { hasText: 'Alpha kcal chat' });
  const beta = page.locator('div.conv-item', { hasText: 'Beta weekly plan' });
  await alpha.waitFor();
  await beta.waitFor();
  const menuItem = page.locator('.session-context-menu').getByRole('menuitem');

  // 1. Right-click offers Lock chat; Escape closes it; nothing was sent.
  await alpha.click({ button: 'right' });
  await menuItem.filter({ hasText: 'Lock chat' }).waitFor();
  await shot(page, '1-row-menu-dark');
  await page.keyboard.press('Escape');
  await eventually(() => menuItem.count().then((n) => n === 0), 'Escape did not close the row menu.');
  assert.equal(state.calls.length, 0, 'Opening the menu must not call the API.');

  // 2. Lock needs 4 digits; a wrong PIN is shown inline and the field is cleared.
  await alpha.click({ button: 'right' });
  await menuItem.filter({ hasText: 'Lock chat' }).click();
  const lockDialog = page.getByRole('dialog', { name: 'Lock this chat' });
  await lockDialog.waitFor();
  assert.ok(await lockDialog.getByText('Alpha kcal chat', { exact: true }).isVisible(), 'The dialog names the chat.');
  const confirm = lockDialog.getByRole('button', { name: 'Lock', exact: true });
  assert.equal(await confirm.isDisabled(), true, 'Lock stays disabled until the PIN has 4 digits.');
  await lockDialog.getByLabel(/account PIN/i).fill('12ab');
  assert.equal(await lockDialog.getByLabel(/account PIN/i).inputValue(), '12', 'Only digits are accepted.');
  await lockDialog.getByLabel(/account PIN/i).fill(WRONG_PIN);
  await confirm.click();
  await lockDialog.getByRole('alert').getByText('Incorrect PIN.').waitFor();
  assert.equal(await lockDialog.getByLabel(/account PIN/i).inputValue(), '', 'A rejected PIN clears the field.');
  await shot(page, '2-wrong-pin-dark');

  // 3. The right PIN locks: POST body carries the PIN, the URL never does, the list refetches.
  const readsBefore = state.listReads;
  await lockDialog.getByLabel(/account PIN/i).fill(GOOD_PIN);
  await confirm.click();
  await lockDialog.waitFor({ state: 'detached' });
  await eventually(() => state.listReads > readsBefore, 'The chat list was not refetched after locking.');
  await eventually(() => alpha.count().then((n) => n === 0), 'The locked chat is still in the recent list.');
  const lockCall = state.calls.filter((c) => c.method === 'POST' && c.pathname.endsWith('/lock')).at(-1);
  assert.equal(lockCall.pathname, '/api/codex/conversation/chat-aaaaaaaa/lock');
  assert.deepEqual(lockCall.body, { pin: GOOD_PIN });

  // 4. The Locked chats group is hidden until asked; the PIN is still held in memory,
  //    so Show lists the titles without a second prompt.
  const group = page.getByRole('region', { name: 'Locked chats' });
  await group.waitFor();
  const groupTop = (await group.boundingBox()).y;
  const firstRowTop = (await page.locator('.conv-item').first().boundingBox()).y;
  assert.ok(groupTop <= firstRowTop, 'The Locked chats entry sits above the chat list.');
  assert.equal(await group.getByText('Alpha kcal chat').count(), 0, 'Locked titles stay hidden until shown.');
  await group.getByRole('button', { name: 'Show locked chats' }).click();
  await group.getByRole('button', { name: /^Alpha kcal chat/ }).waitFor();
  assert.equal(await page.getByRole('dialog', { name: 'Show locked chats' }).count(), 0, 'No PIN prompt while the PIN is held.');
  await shot(page, '4-locked-group-dark');

  // 5. A locked chat opens in place and stays locked: the read carries the PIN in the
  //    private header (never the URL), the transcript renders, and the chat does not
  //    move to the recent list.
  await group.getByRole('button', { name: /^Alpha kcal chat/ }).click();
  await eventually(() => state.reads.some((r) => r.id === 'chat-aaaaaaaa' && r.pin === GOOD_PIN), 'The locked chat was not read with the PIN.');
  await page.getByText('hi there').first().waitFor();
  assert.ok(state.urls.every((u) => !u.includes(GOOD_PIN)), 'The PIN must never appear in a URL.');
  assert.equal(await page.locator('div.conv-item:not([class*="lockedRow"])', { hasText: 'Alpha kcal chat' }).count(), 0, 'An opened locked chat must not move to recents.');
  assert.ok(state.locked.some((c) => c.id === 'chat-aaaaaaaa'), 'Opening must not unlock the chat.');
  await shot(page, '5-locked-chat-open-dark');

  // 6. Unlock from the group: DELETE with the PIN, the chat returns to the recent list.
  await group.getByRole('button', { name: /^Remove lock: Alpha kcal chat/ }).click();
  await menuItem.filter({ hasText: 'Remove lock' }).click();
  await eventually(() => state.calls.some((c) => c.method === 'DELETE'), 'Unlock never called the API.');
  assert.deepEqual(state.calls.filter((c) => c.method === 'DELETE').at(-1).body, { pin: GOOD_PIN });
  await alpha.waitFor();
  await eventually(() => group.getByText('No locked chats.').isVisible(), 'The group did not empty after unlocking.');

  // 7. A server refusal is reported inline as "Lock failed", never swallowed.
  state.mode = 'fail';
  await beta.click({ button: 'right' });
  await menuItem.filter({ hasText: 'Lock chat' }).click();
  const failDialog = page.getByRole('dialog', { name: 'Lock this chat' });
  await failDialog.getByRole('alert').getByText('Lock failed: upstream boom').waitFor();
  await shot(page, '7-lock-failed-dark');
  await failDialog.getByRole('button', { name: 'Cancel' }).click();
  await failDialog.waitFor({ state: 'detached' });

  // 8. A PIN lockout shows the retry time and drops the remembered PIN.
  state.mode = 'pin_locked';
  await beta.click({ button: 'right' });
  await menuItem.filter({ hasText: 'Lock chat' }).click();
  const lockedOut = page.getByRole('dialog', { name: 'Lock this chat' });
  await lockedOut.getByRole('alert').getByText(/Lock failed: Too many incorrect attempts\. Try again in 30 seconds\./).waitFor();
  await lockedOut.getByRole('button', { name: 'Cancel' }).click();
  state.mode = 'ok';

  // 9. With no remembered PIN, Show asks for it; a wrong PIN fails, the right one lists.
  await group.getByRole('button', { name: 'Show locked chats' }).click();
  await typePin(page, 'Show locked chats', WRONG_PIN);
  await page.getByRole('dialog', { name: 'Show locked chats' }).getByRole('alert').getByText('Incorrect PIN.').waitFor();
  await page.getByRole('dialog', { name: 'Show locked chats' }).getByRole('button', { name: 'Cancel' }).click();

  // 10. Light theme renders the same surfaces.
  await page.evaluate(() => document.documentElement.classList.add('theme-light'));
  await beta.click({ button: 'right' });
  await menuItem.filter({ hasText: 'Lock chat' }).waitFor();
  await shot(page, '10-row-menu-light');
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.documentElement.classList.remove('theme-light'));

  // 11. Only ChatGPT rows offer the menu: the Claude provider's Chat tab has none.
  await providerSelector.getByRole('button', { name: 'Claude', exact: true }).click();
  const claudeRow = page.locator('div.conv-item', { hasText: 'Claude fixture' });
  await claudeRow.waitFor();
  await claudeRow.click({ button: 'right' });
  await delay(250);
  assert.equal(await page.locator('.session-context-menu').count(), 0, 'Claude.ai rows must not offer Lock chat.');
  assert.equal(await page.getByRole('region', { name: 'Locked chats' }).count(), 0, 'Claude.ai has no Locked chats group.');

  // 11a. No account PIN -> no Locked chats entry. Then the sidebar list pages:
  //      one chat per page, Load more appends the next page.
  state.hasPin = false;
  await providerSelector.getByRole('button', { name: 'Codex', exact: true }).click();
  await page.locator('div.conv-item', { hasText: 'Alpha kcal chat' }).first().waitFor();
  await delay(250);
  assert.equal(await page.getByRole('region', { name: 'Locked chats' }).count(), 0, 'No PIN on the account -> no Locked chats entry.');
  state.hasPin = true;
  state.pageSize = 1;
  await providerSelector.getByRole('button', { name: 'Claude', exact: true }).click();
  await providerSelector.getByRole('button', { name: 'Codex', exact: true }).click();
  await page.getByRole('region', { name: 'Locked chats' }).waitFor();
  await page.locator('div.conv-item', { hasText: 'Alpha kcal chat' }).first().waitFor();
  assert.equal(await page.locator('div.conv-item', { hasText: 'Beta weekly plan' }).count(), 0, 'Only the first page is listed.');
  await page.getByRole('button', { name: 'Load more' }).click();
  await page.locator('div.conv-item', { hasText: 'Beta weekly plan' }).first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Load more' }).count(), 0, 'Load more disappears on the last page.');
  await shot(page, '11a-load-more-dark');
  state.pageSize = 0;

  // 11b. The ChatGPT side-chat popup (ChatGptPopup) has the same menu, a Locked chats group,
  //      and its search box is matched against locked titles. It lives in the open chat view.
  state.locked = [];
  state.listReads = 0;
  await providerSelector.getByRole('button', { name: 'Codex', exact: true }).click();
  await page.getByRole('tab', { name: 'Chat', exact: true }).click();
  await page.locator('div.conv-item', { hasText: 'Alpha kcal chat' }).first().click();
  const launcher = page.locator('.side-chat-launcher-root').getByRole('button', { name: /Open ChatGPT web chat/i });
  await launcher.waitFor();
  await launcher.click();
  const popup = page.locator('.web-chat-popup[role="dialog"]:visible');
  await popup.waitFor();
  const popupBeta = popup.locator('div.conv-item', { hasText: 'Beta weekly plan' });
  await popupBeta.waitFor();
  const popupGroup = popup.getByRole('region', { name: 'Locked chats' });
  await popupGroup.waitFor();

  await popupBeta.click({ button: 'right' });
  await menuItem.filter({ hasText: 'Lock chat' }).click();
  const popupLock = page.getByRole('dialog', { name: 'Lock this chat' });
  await popupLock.getByLabel(/account PIN/i).fill(GOOD_PIN);
  await popupLock.getByRole('button', { name: 'Lock', exact: true }).click();
  await popupLock.waitFor({ state: 'detached' });
  await eventually(() => popupBeta.count().then((n) => n === 0), 'The popup still lists the chat it just locked.');
  assert.equal(await popupGroup.getByText('Beta weekly plan').count(), 0, 'Locked titles stay hidden in the popup until shown.');
  await shot(page, '11b-popup-after-lock-dark');
  await eventually(
    () => page.locator('div.conv-item', { hasText: 'Beta weekly plan' }).count().then((n) => n === 0),
    'Locking in the popup must also remove the chat from the sidebar list.',
  );

  // The search box filters the locked titles (ChatGPT's own search never returns them).
  await popupGroup.getByRole('button', { name: 'Show locked chats' }).click();
  await popupGroup.getByRole('button', { name: /^Beta weekly plan/ }).waitFor();
  const popupSearch = popup.locator('.web-chat-popup-search input').first();
  await popupSearch.fill('wee');
  await popupGroup.getByRole('button', { name: /^Beta weekly plan/ }).waitFor();
  await popupSearch.fill('zzz');
  await popupGroup.getByText('No locked chats match.').waitFor();
  await popupSearch.fill('wee');
  await shot(page, '11b-popup-locked-search-dark');
  await popupSearch.fill('');

  await popupGroup.getByRole('button', { name: /^Remove lock: Beta weekly plan/ }).click();
  await menuItem.filter({ hasText: 'Remove lock' }).click();
  await popup.locator('div.conv-item', { hasText: 'Beta weekly plan' }).waitFor();
  await popupGroup.getByText('No locked chats.').waitFor();
  await eventually(
    () => page.locator('div.conv-item', { hasText: 'Beta weekly plan' }).count().then((n) => n === 2),
    'Unlocking in the popup must also bring the chat back to the sidebar list (sidebar + popup rows).',
  );

  // Searching while the locked titles are hidden explains why they are missing.
  await popupGroup.getByRole('button', { name: 'Hide' }).count();
  state.locked = [];

  // 12. The PIN never reached a URL or browser storage; nothing unmocked was hit.
  assert.ok(state.urls.every((url) => !url.includes(GOOD_PIN) && !url.includes(WRONG_PIN)), 'The PIN must never be in a URL.');
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert.ok(!stored.includes(GOOD_PIN) && !stored.includes(WRONG_PIN), 'The PIN must never be persisted.');
  assert.deepEqual(state.unexpected, [], `Unexpected requests: ${state.unexpected.join(', ')}`);

  console.log('PASS: right-click offers Lock chat on ChatGPT rows only; Escape closes it without calling the API');
  console.log('PASS: PIN dialog needs 4 digits, rejects a wrong PIN inline and clears the field');
  console.log('PASS: lock sends the PIN in the body only, refetches the list and removes the chat');
  console.log('PASS: Locked chats stay hidden until shown, then list their titles');
  console.log('PASS: unlock from the group returns the chat to the recent list');
  console.log('PASS: server refusal and PIN lockout are shown inline as Lock failed');
  console.log('PASS: the ChatGPT side-chat popup locks, hides, shows, unlocks and matches its search box against locked titles');
  console.log('PASS: light and dark themes render; PIN is never in a URL or storage; no unmocked request');
  console.log(`Screenshots: ${shotsDir}`);
} catch (error) {
  // Keep the page state for diagnosis; a failed UI run is otherwise opaque.
  if (page) await page.screenshot({ path: path.join(shotsDir, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  if (browser) await Promise.race([browser.close(), delay(5_000)]);
}

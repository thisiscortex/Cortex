import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { findBrowserExecutable } from './lib/verification-platform.mjs';

const baseUrl = process.env.CORTEX_E2E_URL || 'http://127.0.0.1:3101';
const executablePath = findBrowserExecutable();

assert.ok(executablePath, 'Chrome, Edge, or Chromium is required for this E2E check.');

const pendingGates = new Set();

function createGate() {
  let resolve;
  let released = false;
  const promise = new Promise((done) => { resolve = done; });
  const gate = {
    promise,
    release() {
      if (released) return;
      released = true;
      pendingGates.delete(gate);
      resolve();
    },
  };
  pendingGates.add(gate);
  return gate;
}

function releasePendingGates() {
  for (const gate of [...pendingGates]) gate.release();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function eventually(check, message, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      lastError = error;
    }
    await delay(50);
  }
  if (lastError) throw new Error(`${message}: ${lastError.message || lastError}`);
  throw new Error(message);
}

function message(role, text, timestamp) {
  return { role, text, timestamp };
}

function createFlow({ provider, source, routeName, productName }) {
  const prefix = routeName === 'gemini' ? 'gemini-e2e' : 'grok-e2e';
  const firstItems = Array.from({ length: 7 }, (_, index) => ({
    id: `${prefix}-thread-${index + 1}`,
    name: `${productName} fixture ${index + 1}`,
    updatedAt: `2026-07-${String(14 - index).padStart(2, '0')}T08:00:00.000Z`,
    createdAt: `2026-07-${String(7 - Math.min(index, 6)).padStart(2, '0')}T08:00:00.000Z`,
    pinned: index === 0,
  }));
  const extraItem = {
    id: `${prefix}-thread-8`,
    name: `${productName} fixture 8`,
    updatedAt: '2026-07-06T08:00:00.000Z',
    createdAt: '2026-07-01T08:00:00.000Z',
    pinned: false,
  };
  const selected = firstItems[0];
  const outgoing = `${productName} popup E2E outgoing`;
  const handoffDraft = `${productName} unsent side-chat handoff draft`;
  const canonicalReply = `${productName} canonical reply from mocked NDJSON`;
  const failedMainOutgoing = `${productName} mocked failed full-chat outgoing`;
  const canonicalTitle = `${productName} canonical fixture title`;
  const warning = `${productName} mocked transcript warning`;
  const initialDetail = {
    title: null,
    messages: [
      message('user', `${productName} seed question`, '2026-07-15T01:00:00.000Z'),
      message('assistant', `${productName} seed answer`, '2026-07-15T01:00:01.000Z'),
    ],
  };
  const canonicalDetail = {
    title: canonicalTitle,
    messages: [
      ...initialDetail.messages,
      message('user', outgoing, '2026-07-15T01:01:00.000Z'),
      message('assistant', canonicalReply, '2026-07-15T01:01:01.000Z'),
    ],
    warnings: [warning],
  };

  return {
    provider,
    source,
    routeName,
    productName,
    firstItems,
    extraItem,
    selected,
    outgoing,
    handoffDraft,
    canonicalReply,
    failedMainOutgoing,
    canonicalTitle,
    warning,
    initialDetail,
    canonicalDetail,
    cursor: `${prefix}-cursor-2`,
    detailGate: createGate(),
    sendGate: createGate(),
    popupFailureGate: createGate(),
    mainFailureGate: createGate(),
    listCursors: [],
    detailReads: 0,
    postBodies: [],
    rejectNextPost: false,
    rejectGate: null,
    canonicalAvailable: false,
    failNextDetailRead: false,
  };
}

const flows = [
  createFlow({
    provider: 'Antigravity',
    source: 'gemini',
    routeName: 'gemini',
    productName: 'Gemini',
  }),
  createFlow({
    provider: 'Grok',
    source: 'grok-web',
    routeName: 'grok',
    productName: 'Grok.com',
  }),
];

const codexPopupConversations = {
  items: [
    {
      id: 'chatgpt-e2e-thread-1',
      name: 'ChatGPT fixture 1',
      updatedAt: '2026-07-15T08:00:00.000Z',
      createdAt: '2026-07-10T08:00:00.000Z',
    },
    {
      id: 'chatgpt-e2e-thread-2',
      name: 'ChatGPT fixture 2',
      updatedAt: '2026-07-14T08:00:00.000Z',
      createdAt: '2026-07-09T08:00:00.000Z',
    },
  ],
  total: 2,
  offset: 0,
  limit: 50,
  nextOffset: null,
};

let settingsReads = 0;
const settingsPatches = [];
const unexpectedAccountRequests = [];
const blockedMutations = [];
let codexPopupListReads = 0;

async function fulfillJson(route, body, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(body),
  });
}

async function handleAppApi(route) {
  const request = route.request();
  const method = request.method();
  const url = new URL(request.url());
  const { pathname, searchParams } = url;

  for (const flow of flows) {
    const listPath = `/api/${flow.routeName}/conversations`;
    const detailPath = `/api/${flow.routeName}/conversation/${encodeURIComponent(flow.selected.id)}`;
    const controlPath = flow.source === 'grok-web' ? '/api/grok/control' : null;

    if (pathname === listPath) {
      if (method !== 'GET') {
        unexpectedAccountRequests.push(`${method} ${pathname}`);
        await fulfillJson(route, { error: 'Unexpected mocked list method.' }, 599);
        return;
      }
      const cursor = searchParams.get('cursor');
      flow.listCursors.push(cursor);
      if (!cursor) {
        await fulfillJson(route, {
          items: flow.firstItems,
          total: 8,
          limit: 50,
          nextCursor: flow.cursor,
        });
        return;
      }
      if (cursor === flow.cursor) {
        await fulfillJson(route, {
          // The first row deliberately overlaps page one. The UI must dedupe it.
          items: [flow.firstItems[6], flow.extraItem],
          total: 8,
          limit: 50,
          nextCursor: null,
        });
        return;
      }
      unexpectedAccountRequests.push(`${method} ${pathname}?cursor=${cursor}`);
      await fulfillJson(route, { error: 'Unexpected mocked cursor.' }, 599);
      return;
    }

    if (pathname === detailPath) {
      if (method === 'GET') {
        flow.detailReads += 1;
        if (flow.detailReads === 1) await flow.detailGate.promise;
        if (flow.failNextDetailRead) {
          flow.failNextDetailRead = false;
          await fulfillJson(route, { error: `${flow.productName} mocked canonical reread failure` }, 502);
          return;
        }
        await fulfillJson(route, flow.canonicalAvailable ? flow.canonicalDetail : flow.initialDetail);
        return;
      }
      if (method === 'POST') {
        let body = {};
        try {
          body = JSON.parse(request.postData() || '{}');
        } catch {
          body = { invalidJson: true };
        }
        flow.postBodies.push(body);
        if (flow.rejectNextPost) {
          flow.rejectNextPost = false;
          const rejectGate = flow.rejectGate;
          flow.rejectGate = null;
          if (rejectGate) await rejectGate.promise;
          if (flow.source === 'gemini' && flow.canonicalAvailable) {
            await route.fulfill({
              status: 200,
              headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
              body: 'malformed truncated event\n',
            });
            return;
          }
          await fulfillJson(route, {
            error: `${flow.productName} mocked full-chat send failure`,
            code: 'WEB_HISTORY_UPSTREAM_ERROR',
          }, 502);
          return;
        }
        await flow.sendGate.promise;
        flow.canonicalAvailable = true;
        await route.fulfill({
          status: 200,
          headers: {
            'content-type': 'application/x-ndjson; charset=utf-8',
            'cache-control': 'no-cache',
          },
          body: `${JSON.stringify({ type: 'done', conversation: flow.canonicalDetail })}\n`,
        });
        return;
      }
      unexpectedAccountRequests.push(`${method} ${pathname}`);
      await fulfillJson(route, { error: 'Unexpected mocked detail method.' }, 599);
      return;
    }

    if (controlPath && pathname === controlPath) {
      if (method !== 'POST') {
        unexpectedAccountRequests.push(`${method} ${pathname}`);
        await fulfillJson(route, { error: 'Unexpected mocked control method.' }, 599);
        return;
      }
      let body = {};
      try {
        body = JSON.parse(request.postData() || '{}');
      } catch {
        body = { invalidJson: true };
      }
      if (body.action === 'auth-status') {
        await fulfillJson(route, true);
        return;
      }
      if (body.action === 'warm' || body.action === 'reconnect') {
        await fulfillJson(route, { ok: true });
        return;
      }
      unexpectedAccountRequests.push(`${method} ${pathname}`);
      await fulfillJson(route, { error: 'Unexpected mocked control action.' }, 599);
      return;
    }
  }

  if (/^\/api\/(?:gemini|grok)(?:\/|$)/.test(pathname)) {
    unexpectedAccountRequests.push(`${method} ${pathname}${url.search}`);
    await fulfillJson(route, { error: 'Unmocked web-conversation account request blocked.' }, 599);
    return;
  }

  if (pathname === '/api/settings') {
    if (method === 'GET') {
      settingsReads += 1;
      await fulfillJson(route, {
        defaultProvider: 'claude',
        permissionMode: 'default',
        autoUpdateEnabled: false,
        fontScale: 1,
        agentModelByProvider: {},
        agentReasoningByProvider: {},
      });
      return;
    }
    if (method === 'PATCH') {
      const body = JSON.parse(request.postData() || '{}');
      settingsPatches.push(body);
      await fulfillJson(route, body);
      return;
    }
  }

  if (pathname === '/api/codex/conversations' && method === 'GET') {
    codexPopupListReads += 1;
    await fulfillJson(route, codexPopupConversations);
    return;
  }

  if (pathname === '/api/projects' && method === 'GET') {
    await fulfillJson(route, []);
    return;
  }
  if (/^\/api\/(?:claude|codex|antigravity|grok)-cli\/status$/.test(pathname) && method === 'GET') {
    const associatedCliUnavailable = pathname === '/api/antigravity-cli/status'
      || pathname === '/api/grok-cli/status';
    await fulfillJson(route, associatedCliUnavailable
      ? { installed: false, loggedIn: false }
      : { installed: true, loggedIn: true });
    return;
  }
  if (pathname === '/api/local-llm/status' && method === 'GET') {
    await fulfillJson(route, { reachable: false, settings: {}, runtimes: [], detected: [] });
    return;
  }
  if (pathname === '/api/agent-models' && method === 'GET') {
    await fulfillJson(route, { models: [], selectedModel: '', selectedReasoning: '' });
    return;
  }
  if (pathname === '/api/skills' && method === 'GET') {
    await fulfillJson(route, { skills: [] });
    return;
  }
  if (pathname === '/api/status' && method === 'GET') {
    await fulfillJson(route, { settings: { installedProducts: {} } });
    return;
  }
  if (pathname === '/api/update' && method === 'GET') {
    await fulfillJson(route, {
      current: 'cortex-v0.0.0',
      latest: 'cortex-v0.0.0',
      updateAvailable: false,
      status: { state: 'idle', progress: 0 },
    });
    return;
  }
  if (pathname === '/api/about' && method === 'GET') {
    await fulfillJson(route, {});
    return;
  }
  if (pathname === '/api/cowork/sessions' && method === 'GET') {
    await fulfillJson(route, []);
    return;
  }
  if (pathname === '/api/bot' && method === 'GET') {
    await fulfillJson(route, { running: false, state: 'stopped' });
    return;
  }
  if (pathname === '/api/subscriber' && method === 'GET') {
    await fulfillJson(route, { running: false, enabled: false });
    return;
  }
  if (pathname === '/api/knowledge-graph/bootstrap' && method === 'POST') {
    await fulfillJson(route, { ok: true });
    return;
  }
  if (pathname === '/api/track' && method === 'POST') {
    await fulfillJson(route, { ok: true });
    return;
  }

  // A UI-only verifier must not perform unrelated writes in the developer's
  // project. Block and record anything unsafe that was not explicitly mocked.
  if (method !== 'GET' && method !== 'HEAD') {
    blockedMutations.push(`${method} ${pathname}`);
    await fulfillJson(route, { error: 'Unexpected mutation blocked by popup E2E.' }, 599);
    return;
  }

  await route.continue();
}

async function assertPopupInsideChatStage(dialog) {
  const geometry = await dialog.evaluate((element) => {
    const stage = element.closest('.chat-stage');
    if (!stage) return { contained: false };
    const popupBox = element.getBoundingClientRect();
    const stageBox = stage.getBoundingClientRect();
    return {
      contained: stage.contains(element),
      popup: {
        left: popupBox.left,
        top: popupBox.top,
        right: popupBox.right,
        bottom: popupBox.bottom,
      },
      stage: {
        left: stageBox.left,
        top: stageBox.top,
        right: stageBox.right,
        bottom: stageBox.bottom,
      },
    };
  });
  assert.equal(geometry.contained, true, 'Popup must be rendered inside .chat-stage.');
  const tolerance = 1;
  assert.ok(geometry.popup.left >= geometry.stage.left - tolerance, 'Popup extends left of .chat-stage.');
  assert.ok(geometry.popup.top >= geometry.stage.top - tolerance, 'Popup extends above .chat-stage.');
  assert.ok(geometry.popup.right <= geometry.stage.right + tolerance, 'Popup extends right of .chat-stage.');
  assert.ok(geometry.popup.bottom <= geometry.stage.bottom + tolerance, 'Popup extends below .chat-stage.');
}

function sideChatAnchor(page, productName) {
  return page
    .locator('.side-chat-launcher-root')
    .getByRole('button', { name: new RegExp(`Open ${escapeRegExp(productName)} side chat`, 'i') });
}

function popupHeaderExpandButton(dialog) {
  return dialog.locator('.web-chat-popup-header').getByRole('button', { name: 'Open as full chat', exact: true });
}

async function verifyCrossProviderChatGpt(page) {
  const providerSelector = page.getByRole('group', { name: 'Session provider' });
  await providerSelector.getByRole('button', { name: 'Claude', exact: true }).click();
  const launcher = sideChatAnchor(page, 'Claude.ai');
  await launcher.waitFor();
  await launcher.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Side chat', exact: true });
  await menu.waitFor();
  await page.getByRole('menuitemradio', { name: /^ChatGPT/i }).click();

  const dialog = page.locator('.web-chat-popup[role="dialog"]:visible');
  await dialog.waitFor();
  await assertPopupInsideChatStage(dialog);
  await eventually(() => codexPopupListReads === 1, 'Cross-provider ChatGPT side chat did not load its mocked list.');
  await dialog.getByText('ChatGPT fixture 1', { exact: true }).waitFor();

  await dialog.getByRole('button', { name: 'Minimize', exact: true }).click();
  const updatedLauncher = sideChatAnchor(page, 'ChatGPT');
  await updatedLauncher.waitFor();
  assert.equal(
    await updatedLauncher.evaluate((element) => element === document.activeElement),
    true,
    'Minimizing the shared ChatGPT side chat should return focus to the launcher.',
  );
}

async function exerciseFlow(page, flow) {
  const providerSelector = page.getByRole('group', { name: 'Session provider' });
  const providerButton = providerSelector.getByRole('button', { name: flow.provider, exact: true });
  await providerButton.click();

  const launcher = sideChatAnchor(page, flow.productName);
  await launcher.waitFor();
  await launcher.click();

  // ChatGPT and Claude popups stay mounted with display:none, so scope every
  // assertion to the one visible provider-associated dialog.
  const dialog = page.locator('.web-chat-popup[role="dialog"]:visible');
  await dialog.waitFor();
  await assertPopupInsideChatStage(dialog);

  const rows = dialog.locator('button.web-conversation-popup-row.conv-item');
  await eventually(() => rows.count().then((count) => count === 6), `${flow.productName} did not show six recent chats.`);
  assert.deepEqual(flow.listCursors, [null], `${flow.productName} should auto-load exactly one first page.`);
  assert.equal(
    await rows.filter({ hasText: flow.firstItems[6].name }).count(),
    0,
    'The seventh conversation must stay hidden before See all.',
  );

  await dialog.getByRole('button', {
    name: `Refresh ${flow.productName} conversations`,
    exact: true,
  }).click();
  await eventually(() => flow.listCursors.length === 2, `${flow.productName} explicit refresh did not request the list.`);
  await eventually(() => rows.count().then((count) => count === 6), `${flow.productName} refresh did not restore recents.`);
  assert.deepEqual(flow.listCursors, [null, null]);

  await dialog.locator('button.web-chat-popup-see-all', { hasText: 'See all' }).click();
  await eventually(() => rows.count().then((count) => count === 7), `${flow.productName} See all did not reveal page one.`);

  const loadMore = dialog.getByRole('button', { name: 'Load more conversations', exact: true });
  await loadMore.waitFor();
  await loadMore.click();
  await eventually(() => rows.count().then((count) => count === 8), `${flow.productName} load-more page did not merge.`);
  assert.deepEqual(flow.listCursors, [null, null, flow.cursor]);
  assert.equal(
    await rows.filter({ hasText: flow.firstItems[6].name }).count(),
    1,
    'Cursor overlap must be deduplicated by conversation id.',
  );

  await rows.filter({ hasText: flow.selected.name }).click();
  const composer = dialog.getByRole('textbox', { name: `Message ${flow.productName}`, exact: true });
  const sendButton = dialog.getByRole('button', {
    name: `Send message to ${flow.productName}`,
    exact: true,
  });
  await composer.waitFor();
  await eventually(() => flow.detailReads === 1, `${flow.productName} detail request did not start.`);
  assert.equal(await composer.isDisabled(), true, 'Composer must stay disabled during detail loading.');
  assert.equal(await sendButton.isDisabled(), true, 'Send must stay disabled during detail loading.');
  assert.equal(await dialog.locator('.web-chat-popup-body').getAttribute('aria-busy'), 'true');

  flow.detailGate.release();
  await eventually(() => composer.isEnabled(), `${flow.productName} composer did not unlock after detail loading.`);
  await dialog.getByText(`${flow.productName} seed answer`, { exact: true }).waitFor();
  assert.equal(await dialog.locator('.web-chat-popup-title').innerText(), flow.selected.name);

  await composer.fill(flow.outgoing);
  flow.rejectNextPost = true;
  flow.rejectGate = flow.popupFailureGate;
  await sendButton.click();
  await eventually(() => flow.postBodies.length === 1, `${flow.productName} POST did not start.`);
  await dialog.getByText(flow.outgoing, { exact: true }).waitFor();
  const replying = dialog.getByRole('status', { name: `${flow.productName} is replying`, exact: true });
  await replying.waitFor();
  assert.equal(await replying.locator('.thinking-bubble').count(), 1, 'Delayed send must show ThinkingBubble.');
  assert.equal(await composer.isDisabled(), true, 'Composer must be disabled during send.');
  assert.equal(await sendButton.isDisabled(), true, 'Duplicate send must be disabled during send.');
  assert.equal(await dialog.locator('button.web-chat-popup-stop').count(), 0, 'Browser web popup must not offer Stop.');
  assert.equal(await dialog.getByRole('button', { name: /stop/i }).count(), 0, 'Browser web popup must not expose a Stop action.');

  // Exercise the in-flight guard even if a synthetic submit bypasses the
  // disabled button. It must not create a second account request.
  await dialog.locator('form.web-chat-popup-composer').evaluate((form) => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await delay(100);
  assert.equal(flow.postBodies.length, 1, 'In-flight send guard allowed a duplicate POST.');

  // An ambiguous failure must keep the transcript available but block Back and
  // duplicate sends until the user explicitly resolves the retained draft.
  flow.popupFailureGate.release();
  await dialog.getByText('Message not confirmed', { exact: true }).waitFor();
  assert.equal(await composer.isDisabled(), true, 'Unconfirmed popup send must keep the composer gated.');
  assert.equal(
    await dialog.getByRole('button', { name: 'Back to conversations', exact: true }).isDisabled(),
    true,
    'Back must not discard an unconfirmed popup send.',
  );
  await dialog.getByRole('button', { name: 'Reload conversation', exact: true }).click();
  await eventually(() => flow.detailReads === 2, `${flow.productName} popup recovery did not reread canonically.`);
  assert.equal(await composer.isDisabled(), true, 'An unchanged first reread must remain duplicate-send gated.');
  await dialog.getByText(`${flow.productName} seed answer`, { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Use draft', exact: true }).click();
  await eventually(() => composer.isEnabled(), `${flow.productName} explicit popup draft recovery did not unlock.`);
  assert.equal(await composer.inputValue(), flow.outgoing, 'Popup draft recovery must retain the submitted text.');

  await sendButton.click();
  await eventually(() => flow.postBodies.length === 2, `${flow.productName} recovered popup POST did not start.`);
  await replying.waitFor();
  flow.sendGate.release();
  await dialog.getByText(flow.canonicalReply, { exact: true }).waitFor();
  await eventually(() => composer.isEnabled(), `${flow.productName} composer did not unlock after canonical response.`);
  assert.equal(await composer.inputValue(), '', 'Canonical completion must clear the submitted draft.');
  assert.equal(await replying.count(), 0, 'ThinkingBubble must settle after canonical completion.');
  assert.equal(await dialog.locator('.web-chat-popup-title').innerText(), flow.canonicalTitle);
  await dialog.getByText(flow.warning, { exact: true }).waitFor();
  assert.equal(
    await dialog.locator('.msg.user .bubble').filter({ hasText: flow.outgoing }).count(),
    1,
    'Canonical transcript must replace, not duplicate, the optimistic user row.',
  );
  assert.deepEqual(flow.postBodies, [{ message: flow.outgoing }, { message: flow.outgoing }]);

  await composer.fill(flow.handoffDraft);
  await popupHeaderExpandButton(dialog).click();
  await dialog.waitFor({ state: 'detached' });
  await sideChatAnchor(page, flow.productName).waitFor();
  await eventually(() => flow.detailReads === 3, `${flow.productName} full-chat handoff did not reconcile detail.`);

  const mainTitle = page.locator('#chat-title');
  await eventually(
    async () => (await mainTitle.innerText()) === flow.canonicalTitle,
    `${flow.productName} canonical title did not reach the main chat.`,
  );
  const mainBody = page.locator('#chat-body');
  await mainBody.getByText(flow.canonicalReply, { exact: true }).waitFor();
  await mainBody.getByText(flow.warning, { exact: true }).waitFor();
  assert.equal(
    await mainBody.locator('.msg.user .bubble').filter({ hasText: flow.outgoing }).count(),
    1,
    'Full-chat handoff must preserve one canonical user row.',
  );
  const mainComposer = page.locator('#chat-input textarea');
  await mainComposer.waitFor();
  assert.equal(
    await mainComposer.isEnabled(),
    true,
    `${flow.productName} web chat must not inherit the unavailable associated CLI gate.`,
  );
  assert.equal(
    await mainComposer.inputValue(),
    flow.handoffDraft,
    `${flow.productName} side-chat handoff must preserve its unsent draft in the main composer.`,
  );

  // Composer commands are one-shot. After the transferred draft is cleared,
  // navigating to a CLI draft and reopening this same web conversation must
  // not replay stale text into the newly mounted main composer.
  await mainComposer.fill('');
  await page.locator('button.new-session-btn:visible').click();
  await launcher.waitFor();
  await launcher.click();
  const reopenedDialog = page.locator('.web-chat-popup[role="dialog"]:visible');
  await reopenedDialog.waitFor();
  const reopenedRows = reopenedDialog.locator('button.web-conversation-popup-row.conv-item');
  await eventually(
    () => reopenedRows.filter({ hasText: flow.selected.name }).count().then((count) => count === 1),
    `${flow.productName} conversation did not reappear after navigating away.`,
  );
  const readsBeforeReopen = flow.detailReads;
  await reopenedRows.filter({ hasText: flow.selected.name }).click();
  const reopenedComposer = reopenedDialog.getByRole('textbox', {
    name: `Message ${flow.productName}`,
    exact: true,
  });
  await eventually(() => reopenedComposer.isEnabled(), `${flow.productName} reopened popup did not become writable.`);
  await eventually(
    () => flow.detailReads === readsBeforeReopen + 1,
    `${flow.productName} reopened popup did not reread the canonical conversation.`,
  );
  await popupHeaderExpandButton(reopenedDialog).click();
  await reopenedDialog.waitFor({ state: 'detached' });
  await eventually(
    () => flow.detailReads === readsBeforeReopen + 2,
    `${flow.productName} reopened full chat did not reconcile canonically.`,
  );
  await mainComposer.waitFor();
  assert.equal(
    await mainComposer.inputValue(),
    '',
    `${flow.productName} consumed handoff command replayed after navigation.`,
  );

  // A failed expanded-web-chat send must reject back into ChatInput so the
  // draft is restored after canonical reconciliation removes its optimistic row.
  flow.rejectNextPost = true;
  flow.rejectGate = flow.mainFailureGate;
  flow.failNextDetailRead = flow.source === 'grok-web';
  const detailReadsBeforeFailure = flow.detailReads;
  await mainComposer.fill(flow.failedMainOutgoing);
  await mainComposer.press('Enter');
  await eventually(() => flow.postBodies.length === 3, `${flow.productName} mocked full-chat failure POST did not start.`);
  assert.equal(await mainComposer.inputValue(), '', 'Full-chat composer should clear optimistically while sending.');
  flow.mainFailureGate.release();
  await eventually(
    async () => (await mainComposer.inputValue()) === flow.failedMainOutgoing,
    `${flow.productName} failed full-chat send did not restore its draft.`,
  );
  await eventually(
    () => flow.detailReads === detailReadsBeforeFailure + 1,
    `${flow.productName} failed full-chat send did not reread canonically.`,
  );
  await eventually(() => mainComposer.isDisabled(), `${flow.productName} uncertain send did not gate the composer.`);
  await mainBody.getByRole('button', { name: 'Reconcile', exact: true }).waitFor();
  await mainBody.getByRole('button', { name: 'Mark sent', exact: true }).waitFor();
  assert.equal(
    await mainBody.getByText(flow.failedMainOutgoing, { exact: true }).count(),
    flow.source === 'grok-web' ? 1 : 0,
    'A successful canonical reread removes optimism; a failed reread retains it until recovery.',
  );
  await mainBody.getByRole('button', { name: 'Use draft', exact: true }).click();
  await eventually(() => mainComposer.isEnabled(), `${flow.productName} explicit draft recovery did not unlock the composer.`);
  await eventually(
    () => mainBody.getByText(flow.failedMainOutgoing, { exact: true }).count().then((count) => count === 0),
    `${flow.productName} explicit draft recovery did not remove its optimistic transcript row.`,
  );
  assert.equal(
    await mainComposer.inputValue(),
    flow.failedMainOutgoing,
    'Explicit draft recovery must keep the unconfirmed message available.',
  );
}

let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20_000);
  await page.route('**/api/**', handleAppApi);

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const providerSelector = page.getByRole('group', { name: 'Session provider' });
  await providerSelector.waitFor();
  const hydrationButton = providerSelector.getByRole('button', { name: 'Claude', exact: true });
  const providerElement = await hydrationButton.elementHandle();
  await page.waitForFunction(
    (element) => Object.keys(element).some((key) => key.startsWith('__reactProps')),
    providerElement,
  );
  await eventually(() => settingsReads > 0, 'The mocked settings read did not complete.');

  await verifyCrossProviderChatGpt(page);

  for (const flow of flows) await exerciseFlow(page, flow);

  assert.equal(unexpectedAccountRequests.length, 0, `Unexpected account requests: ${unexpectedAccountRequests.join(', ')}`);
  assert.equal(blockedMutations.length, 0, `Unexpected project mutations: ${blockedMutations.join(', ')}`);
  assert.deepEqual(
    settingsPatches.filter((body) => typeof body.defaultProvider === 'string').map((body) => body.defaultProvider),
    ['claude', 'antigravity', 'grok'],
    'Provider selection must be mocked instead of mutating settings on disk.',
  );

  console.log('PASS: Claude can select and open ChatGPT through the shared side-chat launcher');
  console.log('PASS: minimizing the shared ChatGPT side chat returns focus to the launcher');
  console.log('PASS: Gemini popup covers launcher, refresh, pagination, dedupe, detail loading, and bounded placement');
  console.log('PASS: Gemini popup prevents duplicate sends and replaces optimism with the canonical NDJSON transcript');
  console.log('PASS: Gemini popup hands the canonical conversation to the main chat');
  console.log('PASS: Gemini full-chat handoff preserves its draft once without replay after navigation');
  console.log('PASS: Gemini full chat remains writable when the Antigravity CLI is unavailable');
  console.log('PASS: Gemini full-chat failures gate duplicate sends until explicit draft recovery');
  console.log('PASS: Grok.com popup covers launcher, refresh, pagination, dedupe, detail loading, and bounded placement');
  console.log('PASS: Grok.com popup prevents duplicate sends and replaces optimism with the canonical NDJSON transcript');
  console.log('PASS: Grok.com popup hands the canonical conversation to the main chat');
  console.log('PASS: Grok.com full-chat handoff preserves its draft once without replay after navigation');
  console.log('PASS: Grok.com full chat remains writable when the Grok CLI is unavailable');
  console.log('PASS: Grok.com full-chat failures gate duplicate sends until explicit draft recovery');
  console.log('PASS: all account routes and settings writes were mocked; no real account was contacted');
} finally {
  // Route handlers may be awaiting a deliberately delayed detail/send. Always
  // release them before closing Chromium so a failed assertion cannot strand
  // Playwright or leave an account-shaped request unresolved.
  releasePendingGates();
  await delay(0);
  if (browser) {
    // A route handler that was interrupted by a failed assertion can leave the
    // browser transport waiting even after its gate is released. Do not let
    // cleanup hide the original assertion forever.
    await Promise.race([browser.close(), delay(5_000)]);
  }
}

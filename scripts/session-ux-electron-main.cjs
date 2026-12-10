const assert = require('node:assert/strict');
const fs = require('node:fs');
const { app, BrowserWindow } = require('electron');

app.setPath('userData', process.env.CORTEX_UX_USER_DATA);
app.setPath('sessionData', process.env.CORTEX_UX_SESSION_DATA);
app.on('window-all-closed', () => {});

const resultPath = process.env.CORTEX_UX_RESULT;
const origin = process.env.CORTEX_UX_ORIGIN;
const expectedProjects = 159;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const sanitize = (value) => String(value ?? '').replaceAll(process.env.HOME || '', '<home>').slice(0, 2000);

async function waitFor(window, label, expression, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await window.webContents.executeJavaScript(expression);
    if (value) return value;
    await sleep(20);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function mount(label, soak) {
  const partition = `cortex-session-ux-${label}-${process.pid}`;
  const window = new BrowserWindow({
    show: false,
    width: 1280,
    height: 840,
    webPreferences: { contextIsolation: true, sandbox: true, partition },
  });
  const warnings = [];
  const pageRequests = [];
  const catalogRequests = [];
  window.webContents.on('console-message', (_event, detailsOrLevel, message) => {
    const text = sanitize(detailsOrLevel && typeof detailsOrLevel === 'object' ? detailsOrLevel.message : message);
    if (/same key|unique ["']key|encountered two children/i.test(text)) warnings.push(text);
  });
  const filter = { urls: [`${origin}/api/*`] };
  window.webContents.session.webRequest.onBeforeRequest(filter, (details, callback) => {
    const url = new URL(details.url);
    if (url.pathname === '/api/session-catalog') catalogRequests.push({ startedAt: performance.now(), cursor: url.searchParams.has('cursor') });
    if (url.pathname.endsWith('/page')) pageRequests.push({ startedAt: performance.now(), cursor: url.searchParams.has('cursor') });
    callback({});
  });
  let domReadyAt = 0;
  window.webContents.once('dom-ready', () => { domReadyAt = performance.now(); });
  await window.loadURL(`${origin}/?sessionUx=${label}`);
  const firstRows = await waitFor(window, `${label} first sidebar rows`, "document.querySelectorAll('.session-item').length");
  const firstRowAt = performance.now();
  await waitFor(window, `${label} complete catalog`, `document.querySelectorAll('.project-group').length === ${expectedProjects}`);
  const fullCatalogAt = performance.now();
  const metrics = {
    label,
    phaseDefinitions: {
      firstRowMs: 'dom-ready to the first mounted .session-item',
      fullCatalogMs: 'dom-ready until all 159 canonical project groups are mounted',
    },
    firstRowMs: firstRowAt - domReadyAt,
    fullCatalogMs: fullCatalogAt - domReadyAt,
    firstRows,
    catalogRequests: catalogRequests.length,
  };
  if (!soak) {
    window.destroy();
    return { metrics, warnings, partition };
  }

  const initialPagedRows = await waitFor(window, `${label} initial five project rows`, `(() => {
    const group = [...document.querySelectorAll('.project-group')].find((candidate) => candidate.textContent.includes('UX session 0'));
    return group && group.querySelectorAll('.session-item').length === 5 ? 5 : 0;
  })()`);
  assert.equal(initialPagedRows, 5);
  assert.equal(catalogRequests.filter((request) => request.cursor).length, 0,
    'initial sidebar mount must not eagerly request a project cursor');
  const clickLoadMore = async () => window.webContents.executeJavaScript(`(() => {
    const group = [...document.querySelectorAll('.project-group')].find((candidate) => candidate.textContent.includes('UX session 0'));
    const button = group && [...group.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === 'Load more');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  assert.equal(await clickLoadMore(), true, 'first project Load more control was unavailable');
  await waitFor(window, `${label} ten project rows`, `(() => {
    const group = [...document.querySelectorAll('.project-group')].find((candidate) => candidate.textContent.includes('UX session 0'));
    return group && group.querySelectorAll('.session-item').length === 10;
  })()`);
  assert.equal(await clickLoadMore(), true, 'second project Load more control was unavailable');
  await waitFor(window, `${label} twelve project rows`, `(() => {
    const group = [...document.querySelectorAll('.project-group')].find((candidate) => candidate.textContent.includes('UX session 0'));
    return group && group.querySelectorAll('.session-item').length === 12;
  })()`);
  const projectPageRequests = catalogRequests.filter((request) => request.cursor).length;
  assert.equal(projectPageRequests, 2, '5 → 10 → 12 must use exactly two project-page requests');
  metrics.projectPaging = { initialRows: 5, afterFirst: 10, afterSecond: 12, projectPageRequests };

  const opened = await window.webContents.executeJavaScript(`
    (() => {
      const session = [...document.querySelectorAll('.session-item')].find((node) => node.textContent.includes('UX session 0'));
      if (!session) return false;
      session.click();
      return true;
    })()
  `);
  if (!opened) throw new Error('Could not open the primary session.');
  try {
    await waitFor(window, 'primary transcript', "document.querySelector('#chat-body')?.textContent?.includes('UX stable final answer')");
  } catch (error) {
    const diagnostics = await window.webContents.executeJavaScript(`({
      activeSession: document.querySelector('.session-item.active')?.textContent || null,
      chatText: document.querySelector('#chat-body')?.textContent?.slice(0, 2000) || null,
      alerts: [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent?.slice(0, 500)),
      loading: [...document.querySelectorAll('.loading')].map((node) => node.textContent),
      pageRequestCount: ${pageRequests.length},
    })`);
    throw new Error(`${error.message}; diagnostics=${JSON.stringify(diagnostics)}`);
  }
  await waitFor(window, 'composer textarea', "document.querySelector('#chat-input textarea')", 15_000);
  await window.webContents.executeJavaScript('document.fonts?.ready.then(() => true) ?? true');
  const disclosureReady = await window.webContents.executeJavaScript(`(() => {
    const disclosure = document.querySelector('.turn-activity-toggle, .thinking-toggle');
    if (!disclosure) return false;
    if (disclosure.getAttribute('aria-expanded') !== 'true') disclosure.click();
    return true;
  })()`);
  if (!disclosureReady) throw new Error('Could not find the transcript disclosure stability probe.');
  await waitFor(window, 'expanded transcript disclosure',
    "document.querySelector('.turn-activity-toggle, .thinking-toggle')?.getAttribute('aria-expanded') === 'true'");
  await window.webContents.executeJavaScript('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  const prepared = await window.webContents.executeJavaScript(`
    (() => {
      const body = document.querySelector('#chat-body');
      const rows = [...document.querySelectorAll('#chat-body .msg')];
      const row = rows[Math.floor(rows.length / 2)];
      const disclosure = document.querySelector('.turn-activity-toggle, .thinking-toggle');
      const textarea = document.querySelector('#chat-input textarea');
      if (!body || !row || !disclosure || !textarea) return {
        ready: false,
        missing: { body: !body, row: !row, disclosure: !disclosure, textarea: !textarea },
        chatText: body?.textContent?.slice(-1000) || null,
        buttons: [...document.querySelectorAll('#chat-body button')].map((button) => ({ className: button.className, text: button.textContent })).slice(0, 30),
      };
      row.__cortexUxToken = 'stable-row';
      disclosure.closest('.msg').__cortexDisclosureToken = 'stable-disclosure';
      body.scrollTop = Math.max(1, Math.floor((body.scrollHeight - body.clientHeight) / 2));
      body.dispatchEvent(new Event('scroll', { bubbles: true }));
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(textarea, 'draft survives background polling');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      return {
        ready: true,
        rowKey: row.dataset.historyKey,
        rowIndex: row.dataset.messageIndex,
        disclosureClass: disclosure.className.split(' ')[0],
        scrollTop: body.scrollTop,
        rowViewportTop: row.getBoundingClientRect().top,
        historyFindHidden: !document.querySelector('input[placeholder="Find in loaded history"]')
          && ![...document.querySelectorAll('button')].some((button) => /Find history|Load earlier messages|Load newer messages/.test(button.textContent)),
      };
    })()
  `);
  if (!prepared?.ready) throw new Error(`Could not prepare the transcript stability probe: ${JSON.stringify(prepared)}`);
  const pageRequestsBeforeIdle = pageRequests.length;
  await sleep(30_000);
  const afterIdle = await window.webContents.executeJavaScript(`
    (() => {
      const body = document.querySelector('#chat-body');
      const row = document.querySelector('#chat-body .msg[data-message-index="${prepared.rowIndex}"]');
      const disclosure = document.querySelector('.${prepared.disclosureClass}');
      const textarea = document.querySelector('#chat-input textarea');
      return {
        rowStable: row?.__cortexUxToken === 'stable-row' && row?.dataset.historyKey === ${JSON.stringify(prepared.rowKey)},
        disclosureStable: disclosure?.closest('.msg')?.__cortexDisclosureToken === 'stable-disclosure'
          && disclosure?.getAttribute('aria-expanded') === 'true',
        scrollTop: body?.scrollTop ?? -1,
        rowViewportTop: row?.getBoundingClientRect().top ?? null,
        draft: textarea?.value ?? null,
      };
    })()
  `);
  const idlePageRequests = pageRequests.length - pageRequestsBeforeIdle;
  const viewportDriftPx = Math.abs(afterIdle.rowViewportTop - prepared.rowViewportTop);
  if (!afterIdle.rowStable || !afterIdle.disclosureStable || !Number.isFinite(viewportDriftPx) || viewportDriftPx > 1
    || afterIdle.draft !== 'draft survives background polling' || idlePageRequests < 25) {
    throw new Error(`Idle poll stability failed: ${JSON.stringify({ prepared, afterIdle, idlePageRequests })}`);
  }

  fs.appendFileSync(process.env.CORTEX_UX_TRANSCRIPT, `${JSON.stringify({
    type: 'response_item',
    payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'valid append marker' }] },
  })}\n`);
  await waitFor(window, 'valid append', "document.querySelector('#chat-body')?.textContent?.includes('valid append marker')", 8_000);
  const afterAppend = await window.webContents.executeJavaScript(`
    (() => {
      const row = [...document.querySelectorAll('#chat-body .msg')]
        .find((candidate) => candidate.dataset.historyKey === ${JSON.stringify(prepared.rowKey)});
      return row?.__cortexUxToken === 'stable-row';
    })()
  `);
  if (!afterAppend) throw new Error('Valid append remounted an existing row.');

  const loadedEarlier = await window.webContents.executeJavaScript(`
    (() => {
      const body = document.querySelector('#chat-body');
      if (!body) return false;
      body.scrollTop = 0;
      body.dispatchEvent(new Event('scroll', { bubbles: true }));
      return true;
    })()
  `);
  if (!loadedEarlier) throw new Error('Continuous history scroll surface did not mount.');
  await waitFor(window, 'earlier transcript page', "document.querySelector('#chat-body')?.textContent?.includes('early marker 1')", 8_000);

  for (const [title, marker] of [['UX session 1', 'Second-session marker 1'], ['UX session 0', 'valid append marker']]) {
    const switched = await window.webContents.executeJavaScript(`
      (() => {
        const target = [...document.querySelectorAll('.session-item')].find((node) => node.textContent.includes(${JSON.stringify(title)}));
        if (!target) return false;
        target.click();
        return true;
      })()
    `);
    if (!switched) throw new Error(`Could not switch to ${title}`);
    await waitFor(window, title, `document.querySelector('#chat-body')?.textContent?.includes(${JSON.stringify(marker)})`, 8_000);
  }

  metrics.chat = {
    idleMs: 30_000,
    idlePageRequests,
    appendObserved: true,
    loadEarlierObserved: true,
    sessionSwitchRoundTrip: true,
    rowStable: true,
    disclosureStable: true,
    scrollDriftPx: Math.abs(afterIdle.scrollTop - prepared.scrollTop),
    viewportDriftPx,
    composerDraftStable: true,
    historyFindHiddenByDefault: prepared.historyFindHidden,
  };
  window.destroy();
  return { metrics, warnings, partition };
}

app.whenReady().then(async () => {
  if (app.getPath('home') !== process.env.CORTEX_EXPECTED_REAL_HOME) throw new Error('Electron HOME changed.');
  const cold = await mount('cold', true);
  await sleep(250);
  const health = await fetch(`${origin}/api/status`, { cache: 'no-store' });
  if (!health.ok) throw new Error(`Standalone server became unhealthy before the warm mount (${health.status}).`);
  const warm = await mount('warm', false);
  const warnings = [...cold.warnings, ...warm.warnings];
  if (warnings.length) throw new Error(`React key warnings: ${JSON.stringify(warnings)}`);
  fs.writeFileSync(resultPath, JSON.stringify({
    cold: cold.metrics,
    warm: warm.metrics,
    isolation: {
      home: app.getPath('home'),
      userData: app.getPath('userData'),
      sessionData: app.getPath('sessionData'),
      partitions: [cold.partition, warm.partition],
    },
  }, null, 2));
  app.quit();
}).catch((error) => {
  fs.writeFileSync(resultPath, JSON.stringify({ error: error?.stack || String(error) }));
  app.quit();
});

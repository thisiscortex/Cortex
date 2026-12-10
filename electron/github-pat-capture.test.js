'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const {
  TOKEN_PATTERN,
  classifyUrl,
  createGithubPatWatcher,
  inspectExpression,
  inspectGithubTokenPage,
  normalizeToken,
  tokenCreationUrl,
  uniqueDescription,
} = require('./github-pat-capture');

const CLASSIC = `ghp_${'a'.repeat(36)}`;
const FINE_GRAINED = `github_pat_${'B'.repeat(22)}_${'c'.repeat(59)}`;

test('the token page prefills the scopes and description Builder needs', () => {
  const url = new URL(tokenCreationUrl());
  assert.equal(url.origin, 'https://github.com');
  assert.equal(url.pathname, '/settings/tokens/new');
  assert.equal(url.searchParams.get('scopes'), 'repo,workflow,user');
  assert.equal(url.searchParams.get('description'), 'Cortex Builder');
});

test('every attempt gets a note GitHub has not seen', () => {
  const at = new Date(2026, 10, 24, 17, 52);
  const first = uniqueDescription(at, () => 0.1);
  const second = uniqueDescription(at, () => 0.7);
  assert.match(first, /^Cortex Builder 2026-11-24 17:52 [0-9a-z]{4}$/);
  assert.notEqual(first, second, 'a retry inside the same minute still differs');
  assert.equal(new URL(tokenCreationUrl(first)).searchParams.get('description'), first);
  assert.ok(first.length <= 255);
});

test('only exact github.com pages are ever inspected', () => {
  assert.equal(classifyUrl('https://github.com/login?return_to=%2Fsettings%2Ftokens%2Fnew'), 'auth');
  assert.equal(classifyUrl('https://github.com/sessions/two-factor'), 'auth');
  assert.equal(classifyUrl('https://github.com/sessions/sudo'), 'auth');
  assert.equal(classifyUrl('https://github.com/settings/tokens/new?scopes=repo'), 'token-form');
  assert.equal(classifyUrl('https://github.com/settings/tokens'), 'token-list');
  assert.equal(classifyUrl('https://github.com/settings/tokens/123456'), 'token-list');
  assert.equal(classifyUrl('https://github.com/'), 'github');
  for (const url of [
    'http://github.com/settings/tokens',
    'https://gist.github.com/settings/tokens',
    'https://github.com.evil.example/settings/tokens',
    'https://evil.example/github.com/settings/tokens',
    'about:blank',
    '',
  ]) assert.equal(classifyUrl(url), 'foreign', url);
});

test('only a real GitHub token shape is accepted', () => {
  assert.equal(normalizeToken(` ${CLASSIC}\n`), CLASSIC);
  assert.equal(normalizeToken(FINE_GRAINED), FINE_GRAINED);
  for (const value of ['', 'ghp_short', 'gho_' + 'a'.repeat(36), 'sk-proj-' + 'a'.repeat(40), `x ${CLASSIC}`, null, 12]) {
    assert.equal(normalizeToken(value), '', String(value));
  }
});

function element(props = {}) {
  return {
    value: '',
    textContent: '',
    checked: false,
    clicks: 0,
    attrs: {},
    click() { this.clicks += 1; this.checked = true; },
    getAttribute(name) { return this.attrs[name] ?? null; },
    dispatchEvent() { return true; },
    setAttribute(name, value) { this.attrs[name] = value; },
    ...props,
  };
}

function stubDocument({ login = 'octocat', tokenText = '', codes = [], form = true, errored = false } = {}) {
  const boxes = { repo: element(), workflow: element(), user: element() };
  const generate = element({ textContent: 'Generate token', disabled: false });
  const description = element();
  const appended = [];
  const doc = {
    boxes,
    generate,
    description,
    appended,
    body: { appendChild: (node) => appended.push(node) },
    createElement: () => element(),
    getElementById: () => null,
    querySelector(selector) {
      if (selector === 'meta[name="user-login"]') return login ? element({ attrs: { content: login } }) : null;
      if (selector === '#new-oauth-token') return tokenText ? element({ textContent: tokenText }) : null;
      if (selector.startsWith('input[name="oauth_access[description]"]')) return form ? description : null;
      const scope = /value="([a-z]+)"/.exec(selector)?.[1];
      return form && scope ? boxes[scope] || null : null;
    },
    querySelectorAll: (selector) => {
      if (selector.startsWith('button[type="submit"]')) return form ? [generate] : [];
      if (selector.startsWith('.errored')) {
        // GitHub always ships a hidden `.flash-error` AJAX banner; a visible one is a real error.
        const hidden = element({ offsetWidth: 0, offsetHeight: 0, getClientRects: () => [] });
        return errored ? [hidden, element({ offsetWidth: 120, offsetHeight: 20 })] : [hidden];
      }
      return codes.map((text) => element({ textContent: text }));
    },
  };
  return doc;
}

const options = (alignForm, submit = false) => ({ tokenPattern: TOKEN_PATTERN, scopes: ['repo', 'workflow', 'user'], description: 'Cortex Builder', alignForm, submit });

test('the page script reports sign-in state and reads only the displayed token', () => {
  assert.deepEqual(inspectGithubTokenPage(stubDocument({ login: '' }), options(false)), { signedIn: false, token: '' });
  assert.equal(inspectGithubTokenPage(stubDocument({ tokenText: CLASSIC }), options(false)).token, CLASSIC);
  // Fallback when GitHub renames the element: a code block holding a token.
  assert.equal(inspectGithubTokenPage(stubDocument({ codes: ['npm install', CLASSIC] }), options(false)).token, CLASSIC);
  // Page text that is not a token is never captured.
  assert.equal(inspectGithubTokenPage(stubDocument({ codes: ['ghp_ is the prefix', `see ${CLASSIC}`] }), options(false)).token, '');
});

test('the form is aligned and only submitted when asked, complete and error-free', () => {
  const doc = stubDocument();
  const result = inspectGithubTokenPage(doc, options(true));
  assert.equal(doc.description.value, 'Cortex Builder');
  assert.equal(doc.boxes.repo.clicks, 1);
  assert.equal(doc.boxes.workflow.clicks, 1);
  assert.deepEqual(result.form, { scopes: ['repo', 'workflow', 'user'], ready: true });
  assert.equal(doc.appended.length, 1, 'one instruction banner');
  assert.equal(doc.generate.clicks, 0, 'aligning alone does not press Generate token');
  assert.equal(result.submitted, undefined);
  // Already-correct boxes are left alone; a typed description is kept.
  const again = stubDocument();
  again.description.value = 'My token';
  again.boxes.repo.checked = true;
  inspectGithubTokenPage(again, options(true));
  assert.equal(again.description.value, 'My token');
  assert.equal(again.boxes.repo.clicks, 0);
  // Not on the form: nothing is touched.
  const other = stubDocument();
  inspectGithubTokenPage(other, options(false));
  assert.equal(other.boxes.repo.clicks, 0);
  assert.equal(other.description.value, '');
});

test('Generate token is pressed once the form is ready, never on errors or a partial form', () => {
  const ready = stubDocument();
  const result = inspectGithubTokenPage(ready, options(true, true));
  assert.equal(result.submitted, true, 'a hidden GitHub error template must not block submission');
  assert.equal(ready.generate.clicks, 1);

  const taken = stubDocument({ errored: true });
  const blocked = inspectGithubTokenPage(taken, options(true, true));
  assert.equal(blocked.form.ready, false, 'a validation error ("Note has already been taken") blocks submission');
  assert.equal(taken.generate.clicks, 0);

  const partial = stubDocument();
  partial.boxes.workflow = null;
  const missing = inspectGithubTokenPage({ ...partial, querySelector: (s) => (s.includes('"workflow"') ? null : partial.querySelector(s)) }, options(true, true));
  assert.equal(missing.form.ready, false, 'a missing scope box blocks submission');
  assert.equal(partial.generate.clicks, 0);

  const off = stubDocument();
  inspectGithubTokenPage(off, options(true, false));
  assert.equal(off.generate.clicks, 0, 'submit must be requested explicitly');
});

test('the serialized expression runs in a bare page context', () => {
  const doc = stubDocument({ tokenText: CLASSIC });
  const result = vm.runInNewContext(inspectExpression(false), { document: doc });
  assert.equal(result.token, CLASSIC);
  assert.equal(result.signedIn, true);
});

function harness(pages) {
  const calls = { created: [], loaded: [], clipboard: [], captured: [], closed: [], executed: 0, expressions: [] };
  let clock = 1_000_000;
  const state = { url: 'https://github.com/login', result: { signedIn: false, token: '' }, destroyed: false };
  const page = {
    id: 7,
    webContents: {
      isDestroyed: () => state.destroyed,
      getURL: () => state.url,
      executeJavaScript: async (expression) => { calls.executed += 1; calls.expressions.push(expression); return state.result; },
      loadURL: async (url) => { calls.loaded.push(url); state.url = url; },
    },
  };
  const watcher = createGithubPatWatcher({
    createPage: (url) => { calls.created.push(url); return page; },
    pageById: (id) => (id === 7 && pages !== false ? page : null),
    closePage: async (id) => { calls.closed.push(id); },
    writeClipboard: (text) => calls.clipboard.push(text),
    onCaptured: (token) => calls.captured.push(token),
    now: () => clock,
    setInterval: () => 0,
    clearInterval: () => {},
  });
  return { watcher, calls, state, tick: (ms) => { clock += ms; } };
}

test('flow: sign in, return to the token form, generate, capture once', async () => {
  const { watcher, calls, state, tick } = harness();
  watcher.start();
  assert.equal(calls.created.length, 1);
  assert.equal(new URL(calls.created[0]).pathname, '/settings/tokens/new');
  const note = new URL(calls.created[0]).searchParams.get('description');
  assert.match(note, /^Cortex Builder \d{4}-\d{2}-\d{2} \d{2}:\d{2} [0-9a-z]{4}$/, 'the prefilled note is unique per flow');

  await watcher.scan();
  assert.equal(watcher.response().status, 'waiting-for-login');
  assert.deepEqual(calls.captured, []);

  // Signed in, but GitHub landed on the dashboard instead of the token page.
  state.url = 'https://github.com/';
  state.result = { signedIn: true, token: '' };
  await watcher.scan();
  assert.equal(watcher.response().status, 'opening-token-page');
  assert.equal(calls.loaded.length, 1);
  assert.equal(calls.loaded[0], calls.created[0], 'the fallback navigation reuses the same unique note');

  // Navigation is throttled and stops once the user reached the form.
  await watcher.scan();
  assert.equal(calls.loaded.length, 1, 'no second navigation inside the gap');
  state.url = tokenCreationUrl();
  await watcher.scan();
  assert.equal(watcher.response().status, 'review-token');
  tick(10_000);
  state.url = 'https://github.com/';
  await watcher.scan();
  assert.equal(calls.loaded.length, 1, 'never navigate again after the form was reached');
  assert.equal(watcher.response().status, 'waiting-for-token');

  // GitHub shows the token once on the list page.
  state.url = 'https://github.com/settings/tokens';
  state.result = { signedIn: true, token: CLASSIC };
  await watcher.scan();
  assert.equal(watcher.response().status, 'captured');
  assert.deepEqual(calls.clipboard, [CLASSIC]);
  assert.deepEqual(calls.captured, [CLASSIC]);
  assert.deepEqual(calls.closed, [7], 'the page showing the token is closed');
  assert.equal(watcher.running(), false);

  await watcher.scan();
  assert.equal(calls.captured.length, 1, 'a finished flow never captures twice');
});

test('flow: the form is submitted once after it stays ready, and again after a sudo detour', async () => {
  const { watcher, calls, state, tick } = harness();
  const submitted = () => calls.expressions.filter((expression) => expression.includes('"submit":true')).length;
  watcher.start();
  state.url = tokenCreationUrl();
  state.result = { signedIn: true, token: '', form: { scopes: ['repo', 'workflow', 'user'], ready: true } };

  await watcher.scan();
  assert.equal(submitted(), 0, 'the first scan only aligns the form');
  tick(500);
  await watcher.scan();
  assert.equal(submitted(), 0, 'GitHub is given time to validate the note');
  tick(1500);
  state.result = { signedIn: true, token: '', form: { ready: true }, submitted: true };
  await watcher.scan();
  assert.equal(submitted(), 1);
  assert.equal(watcher.response().status, 'generating-token');

  // Back on the form without a token: not resubmitted until it is ready again.
  state.result = { signedIn: true, token: '', form: { ready: true } };
  await watcher.scan();
  assert.equal(submitted(), 1);

  // sudo prompt, then a fresh form: aligned, waited for, and submitted again.
  state.url = 'https://github.com/sessions/sudo';
  await watcher.scan();
  state.url = tokenCreationUrl();
  await watcher.scan();
  tick(2000);
  await watcher.scan();
  assert.equal(submitted(), 2);
});

test('a token-shaped string that fails validation is not captured', async () => {
  const { watcher, calls, state } = harness();
  watcher.start();
  state.url = 'https://github.com/settings/tokens';
  state.result = { signedIn: true, token: 'ghp_not-a-token' };
  await watcher.scan();
  assert.deepEqual(calls.captured, []);
  assert.deepEqual(calls.clipboard, []);
});

test('foreign pages are never scripted or redirected', async () => {
  const { watcher, calls, state } = harness();
  watcher.start();
  state.url = 'https://github.com.evil.example/settings/tokens';
  state.result = { signedIn: true, token: CLASSIC };
  await watcher.scan();
  assert.equal(calls.executed, 0, 'no script runs on a lookalike origin');
  assert.deepEqual(calls.captured, []);
  assert.deepEqual(calls.loaded, []);
});

test('the flow times out and reports a closed page', async () => {
  const slow = harness();
  slow.watcher.start();
  slow.tick(16 * 60 * 1000);
  await slow.watcher.scan();
  assert.equal(slow.watcher.response().status, 'timed-out');

  const closed = harness();
  closed.watcher.start();
  closed.state.destroyed = true;
  await closed.watcher.scan();
  assert.equal(closed.watcher.response().status, 'cancelled');
});

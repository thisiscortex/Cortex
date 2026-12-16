import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { createInternalBrowserInjection, __injectionTestUtils } = require('../electron/internal-browser-injection.js');
const { compileUrlPattern, persistentScriptCode, requiredScriptBody } = __injectionTestUtils;

// ── URL patterns ────────────────────────────────────────────────────────────
const sitePattern = compileUrlPattern('https://*.example.com/app/*');
assert.equal(sitePattern.regex.test('https://example.com/app/x'), true, 'a *. wildcard also matches the bare site');
assert.equal(sitePattern.regex.test('https://eu.example.com/app/x?y=1'), true);
assert.equal(sitePattern.regex.test('https://example.com/other'), false);
assert.equal(sitePattern.regex.test('https://evil-example.com/app/x'), false, 'the wildcard must not match a different registrable name');
assert.equal(sitePattern.regex.test('https://example.com.evil.test/app/x'), false);
assert.equal(compileUrlPattern('*://localhost:3000/*').regex.test('http://localhost:3000/a'), true);
for (const rejected of ['*', '*://*/*', 'https://*/app', 'https://*.com/*', 'file:///etc/passwd', 'chrome-extension://abc/*', '']) {
  assert.throws(() => compileUrlPattern(rejected), /urlPattern|wildcard/, `pattern must be refused: ${rejected}`);
}

// The route's pre-approval policy must agree with the Electron owner.
const { injectionScriptBodyProblem, injectionUrlPatternProblem } = await import('../lib/internal-browser-injection-policy');
for (const candidate of [
  'https://*.example.com/app/*', '*://localhost:3000/*', 'http://127.0.0.1:8080/x', 'https://example.com',
  '*', '*://*/*', 'https://*/app', 'https://*.com/*', 'file:///etc/passwd', 'chrome-extension://abc/*', 'https://exa mple.com/*',
]) {
  let electronAccepts = true;
  try { compileUrlPattern(candidate); } catch { electronAccepts = false; }
  assert.equal(injectionUrlPatternProblem(candidate) === null, electronAccepts, `route and Electron disagree on ${candidate}`);
}
for (const candidate of ['return 1;', 'await Promise.resolve(); return 2;', '}})(); x(); (() => {{', 'return (']) {
  let electronAccepts = true;
  try { requiredScriptBody(candidate); } catch { electronAccepts = false; }
  assert.equal(injectionScriptBodyProblem(candidate) === null, electronAccepts, `route and Electron disagree on ${candidate}`);
}

// ── Script bodies cannot escape their wrapper ───────────────────────────────
assert.equal(requiredScriptBody('return document.title;'), 'return document.title;');
assert.equal(requiredScriptBody('await new Promise((r) => setTimeout(r, 1)); return 1;').length > 0, true);
for (const escape of ['}})(); globalThis.escaped = true; (() => {{', '})(); (async () => {', 'return 1; } function x() {']) {
  assert.throws(() => requiredScriptBody(escape), /not a valid async function body/, `wrapper escape must be refused: ${escape}`);
}

// The persistent wrapper runs once per document and only on matching URLs.
function runInDocument(code: string, href: string, context: Record<string, unknown> = {}) {
  const sandbox: Record<string, unknown> = { location: { href }, console, ...context };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox;
}
const counterEntry = { id: 'inj_test', regex: compileUrlPattern('https://example.com/*').regex, source: 'globalThis.hits = (globalThis.hits || 0) + 1;' };
const matched = runInDocument(persistentScriptCode(counterEntry), 'https://example.com/a');
vm.runInContext(persistentScriptCode(counterEntry), matched);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(matched.hits, 1, 'a registered script runs once per document');
const unmatched = runInDocument(persistentScriptCode(counterEntry), 'https://other.test/a');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(unmatched.hits, undefined, 'the URL guard must stop non-matching documents');

// ── Fake Electron pages ─────────────────────────────────────────────────────
class FakeWebContents extends EventEmitter {
  url: string;
  destroyed = false;
  executed: Array<{ world: 'main' | number; code: string }> = [];
  css = new Map<string, string>();
  nextCssKey = 0;
  hang = false;
  attached = true;
  cdpScripts = new Map<string, { source: string; worldName?: string }>();
  nextIdentifier = 0;
  debugger = {
    isAttached: () => this.attached,
    sendCommand: async (method: string, params: Record<string, any>) => {
      if (!this.attached) throw new Error('detached');
      if (method === 'Page.addScriptToEvaluateOnNewDocument') {
        const identifier = String(++this.nextIdentifier);
        this.cdpScripts.set(identifier, { source: params.source, worldName: params.worldName });
        return { identifier };
      }
      if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
        this.cdpScripts.delete(params.identifier);
        return {};
      }
      throw new Error(`unexpected ${method}`);
    },
  };

  constructor(url: string) {
    super();
    this.url = url;
  }

  getURL() { return this.url; }
  isDestroyed() { return this.destroyed; }

  private evaluate(world: 'main' | number, code: string) {
    this.executed.push({ world, code });
    if (this.hang) return new Promise(() => {});
    const pageConsole = { error: () => {}, log: () => {}, warn: () => {} };
    return Promise.resolve(vm.runInNewContext(code, { location: { href: this.url, origin: new URL(this.url).origin }, document: { title: 'Example' }, console: pageConsole }));
  }

  executeJavaScript(code: string) { return this.evaluate('main', code); }
  executeJavaScriptInIsolatedWorld(worldId: number, scripts: Array<{ code: string }>) { return this.evaluate(worldId, scripts[0].code); }
  async insertCSS(css: string) { const key = `css-${++this.nextCssKey}`; this.css.set(key, css); return key; }
  async removeInsertedCSS(key: string) { this.css.delete(key); }
}

function fakePage(id: string, url: string, options: { background?: boolean } = {}) {
  return { id, background: options.background === true, debuggerAttached: true, webContents: new FakeWebContents(url) };
}

const pages = [
  fakePage('p1', 'https://example.com/app/1'),
  fakePage('p2', 'https://other.test/'),
  fakePage('bg', 'https://example.com/app/bg', { background: true }),
];
const consoleLines: string[] = [];
const injection = createInternalBrowserInjection({
  getPage: (id?: string) => (id ? pages.find((page) => page.id === id) || null : pages[0]),
  getPages: () => pages,
  recordConsole: (_page: unknown, _level: string, text: string) => consoleLines.push(text),
  runTimeoutMs: 50,
});
for (const page of pages) injection.wirePage(page);

// run
const target = injection.target({});
assert.deepEqual(target, { pageId: 'p1', origin: 'https://example.com' });
await assert.rejects(injection.run({
  source: 'return 1;', pageId: 'p2', __cortexApprovedOrigin: target.origin,
}), /origin changed/);
assert.equal(pages[1].webContents.executed.length, 0);
const ran = await injection.run({ source: 'return document.title;' });
assert.deepEqual(ran, { pageId: 'p1', url: 'https://example.com/app/1', world: 'isolated', value: 'Example' });
assert.equal(pages[0].webContents.executed.at(-1)?.world, 1005, 'isolated is the default world');
await injection.run({ source: 'return 1;', world: 'main', pageId: 'p2' });
assert.equal(pages[1].webContents.executed.at(-1)?.world, 'main');
await assert.rejects(injection.run({ source: 'return 1;', pageId: 'bg' }), /Background provider pages/);
const extensionPage = fakePage('ext', 'chrome-extension://abc/popup.html');
pages.push(extensionPage);
await assert.rejects(injection.run({ source: 'return 1;', pageId: 'ext' }), (error: any) => error.status === 409);
pages.pop();
pages[0].webContents.hang = true;
await assert.rejects(injection.run({ source: 'return 1;' }), (error: any) => error.code === 'CORTEX_BROWSER_INJECT_TIMEOUT' && error.status === 504,
  'a hanging page must return a timeout instead of holding the call');
pages[0].webContents.hang = false;

// register document-end
await assert.rejects(injection.register({ source: 'return 1;', urlPattern: 'https://example.com/*' }, '', 'script'), /owner/);
const registered = await injection.register({ source: 'globalThis.x = 1;', urlPattern: 'https://example.com/app/*' }, 'owner-a', 'script');
assert.equal(registered.runAt, 'document-end');
assert.equal(registered.world, 'isolated');
assert.equal(registered.appliedCount, 1, 'applies immediately to the open matching page only');
assert.equal(pages[1].webContents.executed.length, 1, 'a non-matching page receives nothing new');
assert.equal(pages[2].webContents.executed.length, 0, 'background pages never receive injected code');
pages[0].webContents.url = 'https://example.com/app/2';
pages[0].webContents.emit('dom-ready');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(injection.list('owner-a').injections[0].appliedCount, 2, 'each new document re-applies the registration');
assert.deepEqual(injection.list('owner-b').injections, [], 'registrations are private to their owner');
await assert.rejects(injection.remove({ injectionId: registered.injectionId }, 'owner-b'), (error: any) => error.status === 404);

// register document-start through CDP, including detach/reattach
const early = await injection.register({ source: 'globalThis.early = 1;', urlPattern: 'https://example.com/*', runAt: 'document-start' }, 'owner-a', 'script');
assert.equal(pages[0].webContents.cdpScripts.size, 1);
assert.equal(pages[1].webContents.cdpScripts.size, 1, 'CDP registrations cover every ordinary page; the guard filters URLs');
assert.equal(pages[2].webContents.cdpScripts.size, 0);
assert.equal([...pages[0].webContents.cdpScripts.values()][0].worldName, 'cortex-agent-injection');
pages[0].webContents.attached = false;
pages[0].debuggerAttached = false;
injection.onDebuggerDetached(pages[0]);
assert.equal(injection.list('owner-a').injections.find((entry: any) => entry.injectionId === early.injectionId).suspendedPages, 1);
pages[0].webContents.attached = true;
pages[0].debuggerAttached = true;
pages[0].webContents.cdpScripts.clear();
injection.onDebuggerAttached(pages[0]);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(pages[0].webContents.cdpScripts.size, 1, 'reattaching the debugger re-registers document-start scripts');
assert.equal(injection.list('owner-a').injections.find((entry: any) => entry.injectionId === early.injectionId).suspendedPages, undefined);

// CSS
const css = await injection.register({ css: 'body { color: red }', urlPattern: 'https://example.com/*' }, 'owner-a', 'css');
assert.equal(css.kind, 'css');
assert.equal(pages[0].webContents.css.size, 1);
pages[0].webContents.emit('did-navigate');
pages[0].webContents.emit('dom-ready');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(pages[0].webContents.css.size, 2, 'the new document receives its own stylesheet (the old key died with its document)');

// remove
const removed = await injection.remove({ all: true }, 'owner-a');
assert.equal(removed.removed.length, 3);
assert.equal(pages[0].webContents.cdpScripts.size, 0, 'removing a document-start script unregisters it from CDP');
assert.equal(pages[1].webContents.cdpScripts.size, 0);
assert.deepEqual(injection.list('owner-a').injections, []);
const executedBefore = pages[0].webContents.executed.length;
pages[0].webContents.emit('dom-ready');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(pages[0].webContents.executed.length, executedBefore, 'a removed registration no longer applies');

// limits and TTL bounds
for (let index = 0; index < 16; index += 1) {
  await injection.register({ source: `globalThis.n${index} = 1;`, urlPattern: 'https://example.com/*' }, 'owner-c', 'script');
}
await assert.rejects(
  injection.register({ source: 'globalThis.extra = 1;', urlPattern: 'https://example.com/*' }, 'owner-c', 'script'),
  (error: any) => error.code === 'CORTEX_BROWSER_INJECT_LIMIT',
);
await injection.remove({ all: true }, 'owner-c');
await assert.rejects(injection.register({ source: 'x', urlPattern: 'https://example.com/*', ttlMinutes: 0 }, 'owner-d', 'script'), /ttlMinutes/);
await assert.rejects(injection.register({ source: 'x', urlPattern: 'https://example.com/*', world: 'page' }, 'owner-d', 'script'), /world/);
const ttl = await injection.register({ source: 'x;', urlPattern: 'https://example.com/*', ttlMinutes: 5 }, 'owner-d', 'script');
assert.equal(Date.parse(ttl.expiresAt) - Date.parse(ttl.createdAt), 5 * 60_000);
await injection.remove({ all: true }, 'owner-d');

// A failing registration records its error instead of throwing on navigation.
const failing = await injection.register({ source: 'throw new Error("boom");', urlPattern: 'https://example.com/*' }, 'owner-e', 'script');
assert.equal(failing.lastError, undefined, 'async errors are reported by the page console, not the host');
await injection.remove({ all: true }, 'owner-e');
assert.deepEqual(consoleLines, [], 'no registration failed on the host side in this run');

console.log('internal browser injection verification passed');

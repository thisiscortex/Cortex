import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer';
import { findBrowserExecutable } from '../lib/verification-platform.mjs';

const options = { scenario: 'idle-home', label: 'baseline', standalone: '.next/standalone' };
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]?.replace(/^--/, '');
  if (!['scenario', 'label', 'standalone', 'url', 'why', 'json', 'selection', 'fixture-root'].includes(key) || !process.argv[i + 1]) throw new Error(`Invalid option ${process.argv[i]}`);
  options[key] = process.argv[i + 1];
}
if (!['idle-home', 'idle-session', 'open-session', 'switch-sessions', 'external-append', 'subagent-open'].includes(options.scenario)) throw new Error('Unknown scenario');
if (options['fixture-root'] && (!['external-append', 'subagent-open'].includes(options.scenario) || !options.url)) throw new Error('--fixture-root is only for an owned external-append/subagent-open --url server');
if (options.url && options.scenario === 'external-append' && !options['fixture-root']) throw new Error('External append --url requires an owned temporary --fixture-root');
if (options.url && options.scenario === 'subagent-open' && !options['fixture-root']) throw new Error('Sub-agent open --url requires an owned temporary --fixture-root');
if (!/^[a-zA-Z0-9_.-]+$/.test(options.label)) throw new Error('Invalid label');
const root = process.cwd();
const output = path.resolve(options.json || `docs/audits/ui-perf/${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' })}-${options.scenario}-${options.label}.json`);
if (fs.existsSync(output)) throw new Error(`Refusing to overwrite raw result: ${output}`);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ui-bench-'));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', cwd: root });
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] ?? null;
};
let child, browser, result, origin = options.url;
let failure = null;
let rollout;
const fixtureId = '22222222-2222-4222-8222-222222222222';
const subagentId = '33333333-3333-4333-8333-333333333333';
const marker = 'CORTEX_UI_BENCH_EXTERNAL_APPEND_COMPLETE';
const processInventory = execFileSync('ps', ['-axo', 'pid=,ppid=,%cpu=,comm='], { encoding: 'utf8' });
// Never record argv: concurrent providers may have prompts or secrets there.
const environment = {
  timestamp: new Date().toISOString(), platform: process.platform, arch: process.arch,
  cpus: os.cpus().map(cpu => cpu.model), memoryBytes: os.totalmem(), node: process.version,
  gitHead: git('rev-parse', 'HEAD').trim(), branch: git('branch', '--show-current').trim(),
  dirtyDiffSha256: hash(git('diff', '--binary')), untrackedPaths: git('ls-files', '--others', '--exclude-standard').trim().split('\n'),
  harnessSha256: hash(fs.readFileSync(import.meta.filename)), processInventory,
  realHome: os.homedir(), limitations: ['Web renderer, not native Electron.', 'GET server caches may write only inside disposable Cortex state.', 'Composite rendered criterion is props/state reference inequality; it is not React profiler duration.'],
};
try {
  let fixtureRoot;
  if (options.scenario === 'external-append' || options.scenario === 'subagent-open') {
    fixtureRoot = options['fixture-root'] ? fs.realpathSync(options['fixture-root']) : path.join(scratch, 'providers');
    if (options['fixture-root']) {
      const leaf = fs.lstatSync(options['fixture-root']);
      const relative = path.relative(fs.realpathSync(os.tmpdir()), fixtureRoot);
      if (!leaf.isDirectory() || leaf.isSymbolicLink() || !relative || relative.startsWith('..') || path.isAbsolute(relative) || !path.basename(fixtureRoot).startsWith('cortex-ui-bench-fixture-') || fs.readdirSync(fixtureRoot).length) throw new Error('Fixture root must be an empty dedicated cortex-ui-bench-fixture-* directory under OS temp');
    }
    const sessions = path.join(fixtureRoot, 'codex/sessions/2026/09/25');
    fs.mkdirSync(sessions, { recursive: true });
    rollout = path.join(sessions, `rollout-2026-09-25T00-00-00-${fixtureId}.jsonl`);
    if (options.scenario === 'external-append') {
      const fixture = fs.readFileSync('scripts/fixtures/subagents/codex/alpha.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
      const meta = fixture[0];
      meta.payload = { id: fixtureId, cwd: scratch, source: 'cli', originator: 'codex_cli_rs' };
      const records = [meta, ...fixture.filter(row => row.type === 'response_item' && row.payload.type === 'message')];
      records.push({ type: 'event_msg', timestamp: '2026-09-25T00:00:04Z', payload: { type: 'task_complete', last_agent_message: 'alpha done' } });
      fs.writeFileSync(rollout, records.map(row => JSON.stringify(row)).join('\n') + '\n');
    } else {
      const cwd = scratch;
      const timestamp = index => `2026-09-25T00:00:${String(index).padStart(2, '0')}Z`;
      const parent = [
        { type: 'session_meta', timestamp: timestamp(0), payload: { id: fixtureId, session_id: fixtureId, cwd, thread_source: 'user', source: 'cli', originator: 'codex_cli_rs' } },
        { type: 'response_item', timestamp: timestamp(1), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Owned sub-agent benchmark fixture' }] } },
        { type: 'event_msg', timestamp: timestamp(2), payload: { type: 'item_completed', item: { type: 'SubAgentActivity', kind: 'completed', agent_thread_id: subagentId, agent_path: '/root/bench_child' } } },
        { type: 'response_item', timestamp: timestamp(3), payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Owned benchmark parent complete' }] } },
        { type: 'event_msg', timestamp: timestamp(4), payload: { type: 'task_complete', turn_id: 'subagent-ui-bench-parent', last_agent_message: 'Owned benchmark parent complete' } },
      ];
      fs.writeFileSync(rollout, parent.map(row => JSON.stringify(row)).join('\n') + '\n');
      const child = [
        { type: 'session_meta', timestamp: timestamp(0), payload: { id: subagentId, session_id: subagentId, cwd, thread_source: 'subagent', parent_thread_id: fixtureId, agent_path: '/root/bench_child', source: { subagent: { thread_spawn: { parent_thread_id: fixtureId, depth: 1, agent_path: '/root/bench_child' } } } } },
        { type: 'response_item', timestamp: timestamp(1), payload: { type: 'agent_message', author: '/root', recipient: '/root/bench_child', content: [{ type: 'input_text', text: 'Message Type: NEW_TASK\nTask name: /root/bench_child\nSender: /root\nPayload:\n' }], encrypted_content: 'owned-benchmark-fixture' } },
      ];
      for (let index = 0; index < 128; index++) child.push({ type: 'event_msg', timestamp: timestamp(2), payload: { type: 'subagent_ui_bench_hidden', index, payload: hash(`hidden:${index}`).repeat(256) } });
      for (let index = 0; index < 20; index++) child.push({ type: 'response_item', timestamp: timestamp(3 + index), payload: { type: 'message', role: index % 2 ? 'assistant' : 'user', content: [{ type: index % 2 ? 'output_text' : 'input_text', text: `Owned benchmark visible row ${index}` }] } });
      child.push({ type: 'event_msg', timestamp: timestamp(59), payload: { type: 'task_complete', turn_id: 'subagent-ui-bench-child', last_agent_message: 'Owned benchmark child complete' } });
      const childPath = path.join(sessions, `rollout-2026-09-25T00-00-01-${subagentId}.jsonl`);
      fs.writeFileSync(childPath, child.map(row => JSON.stringify(row)).join('\n') + '\n');
      environment.subagentFixture = {
        parentBytes: fs.statSync(rollout).size,
        childBytes: fs.statSync(childPath).size,
        parentSha256: hash(fs.readFileSync(rollout)),
        childSha256: hash(fs.readFileSync(childPath)),
        visibleRows: 20,
      };
    }
  }
  if (!origin) {
    let standalone = path.resolve(options.standalone);
    if (!fs.existsSync(path.join(standalone, 'server.js')) && options.standalone === '.next/standalone') {
      for (const entry of fs.readdirSync('dist-electron', { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const directory = path.join('dist-electron', entry.name);
        const app = fs.readdirSync(directory).find(name => name.endsWith('.app'));
        const candidate = app && path.resolve(directory, app, 'Contents/Resources/standalone');
        if (candidate && fs.existsSync(path.join(candidate, 'server.js'))) { standalone = candidate; break; }
      }
    }
    if (!fs.existsSync(path.join(standalone, 'server.js'))) throw new Error('Production standalone not found');
    const node = process.env.CORTEX_BENCH_NODE || process.execPath;
    const version = execFileSync(node, ['-p', 'process.versions.node'], { encoding: 'utf8' }).trim();
    if (Number(version.split('.')[0]) < 22) throw new Error('Standalone needs Node 22+; set CORTEX_BENCH_NODE');
    const socket = net.createServer();
    await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    origin = `http://127.0.0.1:${port}`;
    const state = path.join(scratch, 'state');
    fs.mkdirSync(state);
    // Provider selection is local to this run. Never enable sidecars in a read-only bench.
    fs.writeFileSync(path.join(state, 'settings.json'), JSON.stringify({ defaultProvider: 'codex', resumeSubscriberEnabled: false, autoReplyEnabled: false, resumeSubscriberProviders: {}, installedProducts: {} }));
    const env = { ...process.env, NODE_ENV: 'production', PORT: String(port), HOSTNAME: '127.0.0.1', CORTEX_PROJECT_DIR: state, CORTEX_DATA_DIR: path.join(scratch, 'data') };
    if (fixtureRoot) {
      env.CODEX_HOME = path.join(fixtureRoot, 'codex');
      env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
      env.CORTEX_SESSION_CATALOG_TEST_ROOT = fixtureRoot;
    }
    const log = fs.openSync(path.join(scratch, 'server.log'), 'w');
    child = spawn(node, ['server.js'], { cwd: standalone, env, detached: true, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    Object.assign(environment, { standalone, serverNode: version, serverBuildId: fs.readFileSync(path.join(standalone, '.next/BUILD_ID'), 'utf8').trim(), serverJsSha256: hash(fs.readFileSync(path.join(standalone, 'server.js'))), data: rollout ? 'temporary fixture' : 'real provider HOME, temporary Cortex state' });
    for (let attempt = 0; ; attempt++) {
      if (child.exitCode !== null) throw new Error(`Server exited ${child.exitCode}`);
      try { const response = await fetch(origin + '/api/status'); if (response.ok) break; } catch {}
      if (attempt >= 120) throw new Error('Server did not become ready');
      await sleep(250);
    }
  } else environment.data = 'attached server; read-only browser requests; owner controls server isolation';
  environment.origin = origin;
  // Select deterministically before navigating, excluding both owned and externally active sessions.
  const activity = await (await fetch(origin + '/api/session/activity')).json();
  const active = new Set((activity.active || []).map(row => typeof row === 'string' ? row : row.sessionId));
  const candidates = [];
  let cursor = null;
  do {
    const response = await fetch(origin + '/api/session-catalog?' + new URLSearchParams({ provider: 'codex', limit: '100', ...(cursor ? { cursor } : {}) }));
    if (!response.ok) throw new Error(`Catalog selection HTTP ${response.status}`);
    const catalog = await response.json();
    candidates.push(...catalog.rows.filter(row => !active.has(row.sessionId)));
    cursor = catalog.nextCursor;
  } while (cursor);
  candidates.sort((a, b) => b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId));
  let selected = [];
  if (rollout) selected = candidates.filter(row => row.sessionId === fixtureId);
  else if (options.scenario !== 'idle-home') {
    const pinned = options.selection && fs.existsSync(options.selection) ? JSON.parse(fs.readFileSync(options.selection, 'utf8')) : null;
    for (const candidate of pinned || candidates) {
      const response = await fetch(origin + `/api/session/${encodeURIComponent(candidate.slug)}/${encodeURIComponent(candidate.sessionId)}?provider=codex&filePath=1`);
      const { filePath } = await response.json();
      if (!filePath || filePath.endsWith('.zst')) continue;
      const fd = fs.openSync(filePath, 'r');
      let tail;
      let stat;
      try {
        stat = fs.fstatSync(fd);
        const size = Math.min(stat.size, 1024 * 1024);
        const bytes = Buffer.alloc(size);
        fs.readSync(fd, bytes, 0, size, stat.size - size);
        tail = bytes.toString('utf8');
      } finally { fs.closeSync(fd); }
      const rows = tail.trim().split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
      const terminal = rows.filter(row => row.type === 'event_msg' && ['task_started', 'task_complete', 'task_aborted', 'turn_aborted'].includes(row.payload?.type)).at(-1);
      if (!terminal || terminal.payload.type === 'task_started') continue;
      selected.push({ ...candidate, sourceIdentity: { bytes: stat.size, mtimeMs: stat.mtimeMs, tailSha256: hash(tail) } });
      if (selected.length === 2) break;
    }
    if (options.selection && !pinned) fs.writeFileSync(options.selection, JSON.stringify(selected.map(({ sessionId, slug, updatedAt }) => ({ sessionId, slug, updatedAt })), null, 2) + '\n');
  }
  if (options.scenario !== 'idle-home' && !selected.length) throw new Error('No finished Codex session');
  environment.sessions = selected.slice(0, 2).map(({ sessionId, slug, updatedAt, sourceIdentity }) => ({ sessionId, slug, updatedAt, sourceIdentity }));
  browser = await puppeteer.launch({ executablePath: findBrowserExecutable() || undefined, headless: true, userDataDir: path.join(scratch, 'browser'), args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'], defaultViewport: { width: 1440, height: 1000 } });
  environment.browser = await browser.version();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  const blocked = [];
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || (url.protocol.startsWith('http') && url.origin !== origin)) {
      blocked.push({ method: request.method(), path: url.pathname });
      void request.abort();
    } else void request.continue();
  });
  await page.evaluateOnNewDocument((why) => {
    const commits = [];
    const changes = [];
    let rendererId = 0;
    const nameOf = type => {
      let count = 0;
      while (type && count++ < 5) {
        if (type.displayName || type.name) return type.displayName || type.name;
        type = type.type || type.render;
      }
      return 'Anonymous';
    };
    window.__UI_BENCH = { commits, changes, hookCalls: 0 };
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, renderers: new Map(),
      inject(renderer) { const id = ++rendererId; this.renderers.set(id, renderer); return id; },
      onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
      onCommitFiberRoot(_id, root) {
        window.__UI_BENCH.hookCalls++;
        const rendered = [];
        const walk = fiber => {
          if (!fiber) return;
          if ([0, 1, 2, 11, 14, 15].includes(fiber.tag)) {
            const prior = fiber.alternate;
            if (!prior || fiber.memoizedProps !== prior.memoizedProps || fiber.memoizedState !== prior.memoizedState) {
              const name = nameOf(fiber.type);
              rendered.push(name);
              if (why === name) {
                const keys = new Set([...Object.keys(fiber.memoizedProps || {}), ...Object.keys(prior?.memoizedProps || {})]);
                const contexts = [];
                let nextContext = fiber.dependencies?.firstContext, oldContext = prior?.dependencies?.firstContext;
                while (nextContext) { contexts.push(nextContext.memoizedValue !== oldContext?.memoizedValue); nextContext = nextContext.next; oldContext = oldContext?.next; }
                changes.push({ timestamp: performance.now(), name, mounted: !prior, changedProps: [...keys].filter(key => fiber.memoizedProps?.[key] !== prior?.memoizedProps?.[key]), stateChanged: fiber.memoizedState !== prior?.memoizedState, contexts });
              }
            }
          }
          walk(fiber.child); walk(fiber.sibling);
        };
        walk(root.current);
        commits.push({ timestamp: performance.now(), rendered });
      },
    };
  }, options.why || null);
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const requests = [];
  const byId = new Map();
  cdp.on('Network.requestWillBeSent', event => {
    const url = new URL(event.request.url);
    if (!url.protocol.startsWith('http')) return;
    const query = [...url.searchParams.entries()].sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
    const stack = [];
    let frame = event.initiator.stack;
    while (frame && stack.length < 3) { stack.push(...frame.callFrames.slice(0, 3 - stack.length).map(({ functionName, url, lineNumber, columnNumber }) => ({ functionName, url, line: lineNumber + 1, column: columnNumber + 1 }))); frame = frame.parent; }
    const row = { requestId: event.requestId, method: event.request.method, path: url.pathname, query, queryKeys: [...new Set(query.map(([key]) => key))], key: `${event.request.method} ${url.pathname}?${new URLSearchParams(query)}`, start: event.timestamp * 1000, wallTimeMs: event.wallTime * 1000, status: null, encodedBytes: 0, initiator: stack };
    row.duplicate = requests.some(prior => prior.key === row.key && row.start - prior.start <= 100 && row.start >= prior.start && prior.end === undefined);
    requests.push(row); byId.set(event.requestId, row);
  });
  cdp.on('Network.responseReceived', event => {
    const row = byId.get(event.requestId);
    if (row) Object.assign(row, { status: event.response.status, responseMs: event.timestamp * 1000 - row.start, serverTiming: event.response.headers['Server-Timing'] || event.response.headers['server-timing'] || null, etag: event.response.headers.ETag || event.response.headers.etag || null });
  });
  cdp.on('Network.loadingFinished', event => { const row = byId.get(event.requestId); if (row) Object.assign(row, { end: event.timestamp * 1000, encodedBytes: event.encodedDataLength, durationMs: event.timestamp * 1000 - row.start }); });
  cdp.on('Network.loadingFailed', event => { const row = byId.get(event.requestId); if (row) Object.assign(row, { end: event.timestamp * 1000, error: event.errorText }); });
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.provider-selector', { timeout: 60000 });
  const codexButton = '.provider-selector button:nth-child(2)';
  if (!await page.$eval(codexButton, element => element.classList.contains('active'))) await page.click(codexButton);
  await page.waitForSelector('.project-group', { timeout: 60000 });
  await sleep(3000);
  const timeOriginMs = await page.evaluate(() => performance.timeOrigin);
  const clock = async () => page.evaluate(() => performance.now());
  const startCapture = async () => {
    requests.length = 0; byId.clear();
    return page.evaluate(() => { window.__UI_BENCH.commits.length = 0; window.__UI_BENCH.changes.length = 0; return performance.now(); });
  };
  const open = async (session, scheduledClick = null) => {
    // The actual sidebar handler is invoked, including real project row/window behavior.
    const found = await page.evaluate(({ slug, sessionId }) => {
      // Find the matching project through the DOM's React props, without exposing message text.
      for (const group of document.querySelectorAll('.project-group')) {
        const propsKey = Object.keys(group).find(key => key.startsWith('__reactFiber$'));
        let fiber = propsKey && group[propsKey];
        while (fiber && !fiber.memoizedProps?.project) fiber = fiber.return;
        const props = fiber?.memoizedProps;
        if (props?.project?.slug !== slug) continue;
        const index = props.project.sessions.findIndex(row => row.sessionId === sessionId);
        if (index < 0) continue;
        const label = group.querySelector('.project-label');
        if (label?.classList.contains('collapsed')) label.click();
        return index;
      }
      return -1;
    }, session);
    if (found < 0) throw new Error('Selected session project not mounted');
    // Virtualized sidebar: scroll to the session index if necessary.
    await page.evaluate(({ slug, index }) => {
      for (const group of document.querySelectorAll('.project-group')) {
        const key = Object.keys(group).find(key => key.startsWith('__reactFiber$'));
        let fiber = key && group[key];
        while (fiber && !fiber.memoizedProps?.project) fiber = fiber.return;
        if (fiber?.memoizedProps?.project?.slug !== slug) continue;
        const label = group.querySelector('.project-label');
        if (label?.classList.contains('collapsed')) label.click();
        const scroll = group.closest('#sidebar-body');
        if (scroll) scroll.scrollTop = scroll.scrollTop + group.getBoundingClientRect().top - scroll.getBoundingClientRect().top + index * 50;
      }
    }, { slug: session.slug, index: found });
    await sleep(100);
    const click = await page.evaluate(async ({ slug, index, scheduledClick }) => {
      for (const group of document.querySelectorAll('.project-group')) {
        const key = Object.keys(group).find(key => key.startsWith('__reactFiber$'));
        let fiber = key && group[key];
        while (fiber && !fiber.memoizedProps?.project) fiber = fiber.return;
        if (fiber?.memoizedProps?.project?.slug !== slug) continue;
        const row = group.querySelector(`[data-session-index="${index}"]`);
        if (!row) return null;
        if (scheduledClick !== null) await new Promise(resolve => setTimeout(resolve, Math.max(0, scheduledClick - performance.now())));
        const priorRow = document.querySelector('#chat-body [data-message-index]');
        const priorKey = priorRow?.getAttribute('data-history-key');
        const start = performance.now();
        window.__UI_FIRST_ROW = null;
        window.__UI_ROW_OBSERVER?.disconnect();
        const observer = new MutationObserver(() => {
          const next = document.querySelector('#chat-body [data-message-index]');
          if (next && (!priorRow || next !== priorRow || next.getAttribute('data-history-key') !== priorKey)) { window.__UI_FIRST_ROW = performance.now(); observer.disconnect(); }
        });
        window.__UI_ROW_OBSERVER = observer;
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        row.click();
        return start;
      }
      return null;
    }, { slug: session.slug, index: found, scheduledClick });
    if (click === null) throw new Error('Selected session row not visible');
    await page.waitForFunction(() => window.__UI_FIRST_ROW !== null, { timeout: 60000, polling: 10 });
    const first = await page.evaluate(() => window.__UI_FIRST_ROW);
    return { sessionId: session.sessionId, clickMs: click, firstRowMs: first - click };
  };
  const prepareSubagentParent = async reload => {
    if (reload) {
      // Disposable browser profile: prevent saved active-session restoration
      // from making the explicit parent-row click a no-op after reload.
      await page.evaluate(() => localStorage.clear());
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForSelector('.provider-selector', { timeout: 60000 });
      if (!await page.$eval(codexButton, element => element.classList.contains('active'))) await page.click(codexButton);
      await page.waitForSelector('.project-group', { timeout: 60000 });
    }
    await open(selected[0]);
    await page.waitForFunction(() => [...document.querySelectorAll('details > summary')].some(summary => summary.getAttribute('title') === 'Sub-agents'), { timeout: 30000 });
  };
  const closeSubagentDrawer = async () => {
    const closed = await page.evaluate(() => {
      const drawer = document.querySelector('aside[role="dialog"]');
      const button = drawer?.querySelector('button');
      if (!button) return false;
      button.click();
      return true;
    });
    if (!closed) throw new Error('Sub-agent drawer Close button was unavailable');
    await page.waitForFunction(() => !document.querySelector('aside[role="dialog"]'), { timeout: 10000 });
  };
  const captureSubagentOpen = async phase => {
    const ready = await page.evaluate(() => {
      const summary = [...document.querySelectorAll('details > summary')].find(element => element.getAttribute('title') === 'Sub-agents');
      if (!summary) return false;
      const details = summary.parentElement;
      if (details && !details.open) summary.click();
      return !!details?.querySelector('button[title="View conversation"]');
    });
    if (!ready) throw new Error('Sub-agent drawer trigger was unavailable');
    await startCapture();
    const click = await page.evaluate(() => {
      const summary = [...document.querySelectorAll('details > summary')].find(element => element.getAttribute('title') === 'Sub-agents');
      const button = summary?.parentElement?.querySelector('button[title="View conversation"]');
      if (!button) return null;
      window.__UI_SUBAGENT_FIRST_ROW = null;
      window.__UI_SUBAGENT_ROW_OBSERVER?.disconnect();
      const observer = new MutationObserver(() => {
        if (!document.querySelector('aside[role="dialog"] [data-message-index]') || window.__UI_SUBAGENT_FIRST_ROW !== null) return;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          window.__UI_SUBAGENT_FIRST_ROW = performance.now();
          observer.disconnect();
        }));
      });
      window.__UI_SUBAGENT_ROW_OBSERVER = observer;
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      const started = performance.now();
      button.click();
      return started;
    });
    if (click === null) throw new Error('Sub-agent drawer click failed');
    await page.waitForFunction(() => window.__UI_SUBAGENT_FIRST_ROW !== null, { timeout: 30000, polling: 5 });
    const firstRow = await page.evaluate(() => window.__UI_SUBAGENT_FIRST_ROW);
    for (let attempt = 0; attempt < 600; attempt++) {
      const critical = requests.filter(row => row.path.includes(`/subagents/${subagentId}/page`));
      const registry = requests.filter(row => row.path.endsWith(`/subagents`));
      if (critical.some(row => row.end !== undefined) && registry.some(row => row.end !== undefined)) break;
      if (attempt === 599) throw new Error('Sub-agent requests did not settle');
      await sleep(10);
    }
    const settled = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
    const reactSample = await page.evaluate(() => ({ commits: window.__UI_BENCH.commits, changes: window.__UI_BENCH.changes }));
    const renderCounts = {};
    for (const commit of reactSample.commits) for (const name of commit.rendered) renderCounts[name] = (renderCounts[name] || 0) + 1;
    const requestRows = requests.map(row => ({
      method: row.method,
      path: row.path,
      queryKeys: row.queryKeys,
      status: row.status,
      responseMs: row.responseMs,
      durationMs: row.durationMs,
      encodedBytes: row.encodedBytes,
      duplicate: row.duplicate,
      serverTiming: row.serverTiming,
    }));
    return {
      phase,
      clickToFirstRowMs: firstRow - click,
      clickToSettledPaintMs: settled - click,
      requestCount: requestRows.length,
      duplicateRequestCount: requestRows.filter(row => row.duplicate).length,
      encodedBytes: requestRows.reduce((sum, row) => sum + row.encodedBytes, 0),
      messageRows: await page.$$eval('aside[role="dialog"] [data-message-index]', rows => rows.length),
      commitCount: reactSample.commits.length,
      rendersByComponent: Object.entries(renderCounts).sort((a, b) => b[1] - a[1]).map(([component, count]) => ({ component, count })),
      requests: requestRows,
    };
  };
  const timing = { switches: [] };
  if (options.scenario === 'idle-session' || rollout) await open(selected[0]);
  await sleep(1000);
  const start = await startCapture();
  if (options.scenario === 'idle-home' || options.scenario === 'idle-session') await sleep(60000);
  if (options.scenario === 'open-session') { timing.open = await open(selected[0]); await sleep(5000); }
  if (options.scenario === 'switch-sessions') {
    if (selected.length < 2) throw new Error('Two finished sessions required');
    for (let i = 0; i < 5; i++) {
      timing.switches.push(await open(selected[i % 2], i ? timing.switches[0].clickMs + i * 3000 : null));
    }
    await page.evaluate(async end => { await new Promise(resolve => setTimeout(resolve, Math.max(0, end - performance.now()))); }, timing.switches[0].clickMs + 15000);
    timing.switchCadenceMs = timing.switches.slice(1).map((row, index) => row.clickMs - timing.switches[index].clickMs);
  }
  if (options.scenario === 'subagent-open') {
    const warmups = 5;
    const samples = 30;
    const rendererCold = [];
    const warmReopen = [];
    environment.limitations.push('Renderer-cold samples reload the browser document but retain the owned standalone server process and its bounded server caches; they are not cold-application samples.');
    for (let index = 0; index < warmups + samples; index++) {
      await prepareSubagentParent(true);
      const sample = await captureSubagentOpen('renderer-cold');
      await closeSubagentDrawer();
      if (index >= warmups) rendererCold.push(sample);
    }
    for (let index = 0; index < warmups + samples; index++) {
      const sample = await captureSubagentOpen('warm-reopen');
      await closeSubagentDrawer();
      if (index >= warmups) warmReopen.push(sample);
    }
    const summary = rows => ({
      clickToFirstRowP50Ms: percentile(rows.map(row => row.clickToFirstRowMs), 0.5),
      clickToFirstRowP95Ms: percentile(rows.map(row => row.clickToFirstRowMs), 0.95),
      clickToSettledPaintP50Ms: percentile(rows.map(row => row.clickToSettledPaintMs), 0.5),
      clickToSettledPaintP95Ms: percentile(rows.map(row => row.clickToSettledPaintMs), 0.95),
      requestCount: rows.reduce((sum, row) => sum + row.requestCount, 0),
      duplicateRequestCount: rows.reduce((sum, row) => sum + row.duplicateRequestCount, 0),
      encodedBytes: rows.reduce((sum, row) => sum + row.encodedBytes, 0),
      commitCount: rows.reduce((sum, row) => sum + row.commitCount, 0),
    });
    timing.subagentOpen = {
      protocol: {
        warmups,
        samples,
        firstRow: 'two animation frames after first child message row commit',
        settledPaint: 'two animation frames after transcript and deferred registry requests complete',
        coldKind: 'renderer-reload-with-warm-owned-server',
      },
      rendererCold: { summary: summary(rendererCold), samples: rendererCold },
      warmReopen: { summary: summary(warmReopen), samples: warmReopen },
    };
  }
  if (rollout && options.scenario === 'external-append') {
    const timestamp = '2026-09-25T00:01:00Z';
    const records = [
      { type: 'event_msg', timestamp, payload: { type: 'task_started', turn_id: 'ui-bench-external-turn' } },
      { type: 'response_item', timestamp, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'External benchmark turn' }] } },
      { type: 'response_item', timestamp, payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: marker }] } },
      { type: 'event_msg', timestamp, payload: { type: 'task_complete', turn_id: 'ui-bench-external-turn', last_agent_message: marker } },
    ];
    // Prove that the attached server resolved this owned fixture before writing.
    const sourceResponse = await fetch(origin + `/api/session/${encodeURIComponent(selected[0].slug)}/${fixtureId}?provider=codex&filePath=1`);
    const source = await sourceResponse.json();
    if (!source.filePath || fs.realpathSync(source.filePath) !== fs.realpathSync(rollout)) throw new Error('Attached server did not resolve the owned temporary fixture; refusing append');
    environment.fixtureSourceVerified = true;
    const before = await clock();
    const wall = performance.now();
    fs.appendFileSync(rollout, records.map(row => JSON.stringify(row)).join('\n') + '\n');
    await page.waitForFunction(text => [...document.querySelectorAll('[data-message-index]')].some(row => row.textContent.includes(text)), { polling: 10, timeout: 15000 }, marker);
    timing.externalAppendMs = performance.now() - wall;
    timing.externalAppendBrowserMs = await clock() - before;
    timing.freshnessPass = timing.externalAppendMs <= 1500;
    await sleep(1000);
  }
  const end = await clock();
  const react = await page.evaluate(() => ({ commits: window.__UI_BENCH.commits, changes: window.__UI_BENCH.changes, hookCalls: window.__UI_BENCH.hookCalls, renderers: window.__REACT_DEVTOOLS_GLOBAL_HOOK__.renderers.size }));
  if (!react.renderers || !react.hookCalls) throw new Error('React hook did not observe the renderer');
  const windowStartMs = timing.open?.clickMs ?? timing.switches[0]?.clickMs ?? start;
  const measuredRequests = requests.map(row => ({ ...row, browserStartMs: row.wallTimeMs - timeOriginMs })).filter(row => row.browserStartMs >= windowStartMs && row.browserStartMs <= end);
  const measuredCommits = react.commits.filter(commit => commit.timestamp >= windowStartMs && commit.timestamp <= end);
  if (timing.open || timing.switches.length) {
    const clicks = timing.open ? [timing.open] : timing.switches;
    timing.firstSecondRequests = clicks.map(row => ({ sessionId: row.sessionId, count: measuredRequests.filter(request => request.browserStartMs >= row.clickMs && request.browserStartMs < row.clickMs + 1000).length }));
  }
  const requestsByEndpoint = {};
  for (const row of measuredRequests) {
    const endpoint = `${row.method} ${row.path}${row.queryKeys.length ? '?' + row.queryKeys.join('&') : ''}`;
    const aggregate = requestsByEndpoint[endpoint] ||= { count: 0, bytes: 0, duplicates: 0, statuses: {} };
    aggregate.count++; aggregate.bytes += row.encodedBytes; aggregate.duplicates += Number(row.duplicate);
    aggregate.statuses[row.status] = (aggregate.statuses[row.status] || 0) + 1;
  }
  const renders = {};
  for (const commit of measuredCommits) for (const name of commit.rendered) renders[name] = (renders[name] || 0) + 1;
  result = { scenario: options.scenario, label: options.label, environment, windowMs: end - windowStartMs, windowStartMs, windowEndMs: end, timeOriginMs, requestsByEndpoint, commitsPerSecond: measuredCommits.length / ((end - windowStartMs) / 1000), commitCount: measuredCommits.length, rendersByComponent: Object.entries(renders).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([component, count]) => ({ component, count })), timing, requests: measuredRequests, commits: measuredCommits, why: react.changes, blockedRequests: blocked, browserErrors: errors };
  console.table(Object.entries(requestsByEndpoint).filter(([key]) => key.includes('/api/')).map(([endpoint, values]) => ({ endpoint, ...values, statuses: JSON.stringify(values.statuses) })));
  console.log(JSON.stringify({ output, commitsPerSecond: result.commitsPerSecond, timing }));
  if (timing.freshnessPass === false) process.exitCode = 1;
} catch (error) {
  failure = error;
  result = { scenario: options.scenario, label: options.label, environment, error: String(error.stack || error), serverLog: child && fs.readFileSync(path.join(scratch, 'server.log'), 'utf8').slice(-8000) };
  process.exitCode = 1;
} finally {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
  await browser?.close();
  if (child) {
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
    for (let i = 0; i < 50 && child.exitCode === null; i++) await sleep(100);
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  }
  if (options['fixture-root'] && rollout) fs.rmSync(rollout, { force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
}
if (failure) throw failure;

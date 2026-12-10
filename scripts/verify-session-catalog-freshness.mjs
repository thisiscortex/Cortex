import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer';
import { findBrowserExecutable } from './lib/verification-platform.mjs';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-freshness-'));
const artifact = path.resolve(process.argv[2] || '.next/standalone');
const node = process.env.CORTEX_BENCH_NODE || process.execPath;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const resultPath = process.env.CORTEX_CATALOG_FRESHNESS_JSON;
const sessions = path.join(scratch, 'providers/codex/sessions/2026/10');
fs.mkdirSync(sessions, { recursive: true });
fs.mkdirSync(path.join(scratch, 'state'));
// A project left in a deleted temp folder is hidden, so the fixture's cwd must exist.
fs.mkdirSync(path.join(scratch, 'project'));
fs.writeFileSync(path.join(scratch, 'state/settings.json'), JSON.stringify({ defaultProvider: 'codex',
  resumeSubscriberEnabled: false, autoReplyEnabled: false, installedProducts: {} }));
const write = (id, title) => fs.writeFileSync(path.join(sessions, `rollout-${id}.jsonl`), [
  { type: 'session_meta', payload: { id, cwd: path.join(scratch, 'project'), source: 'cli', originator: 'codex_cli_rs' } },
  { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: title }] } },
  { type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'done' } },
].map(row => JSON.stringify(row)).join('\n') + '\n');
write('22222222-2222-4222-8222-222222222220', 'CATALOG_INITIAL_FIXTURE');
let server, browser;
const stopServer = async () => {
  if (!server?.pid || server.exitCode !== null) return;
  try {
    if (process.platform === 'win32') server.kill('SIGTERM');
    else process.kill(-server.pid, 'SIGTERM');
  } catch {}
  await Promise.race([
    new Promise(resolve => server.once('exit', resolve)),
    wait(2_000),
  ]);
};
try {
  assert(Number(process.versions.node.split('.')[0]) >= 22, 'Use Node 22 for the standalone fixture');
  const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const log = fs.openSync(path.join(scratch, 'server.log'), 'w');
  server = spawn(node, ['server.js'], { cwd: artifact, detached: process.platform !== 'win32', stdio: ['ignore', log, log],
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOSTNAME: '127.0.0.1',
      CORTEX_PROJECT_DIR: path.join(scratch, 'state'), CORTEX_DATA_DIR: path.join(scratch, 'data'),
      CORTEX_SESSION_CATALOG_TEST_MODE: '1', CORTEX_SESSION_CATALOG_TEST_ROOT: path.join(scratch, 'providers') } });
  fs.closeSync(log);
  for (let i = 0; ; i++) {
    assert(server.exitCode === null, 'Standalone fixture exited');
    try { if ((await fetch(origin + '/api/status')).ok) break; } catch {}
    assert(i < 120, 'Standalone fixture did not start'); await wait(100);
  }
  browser = await puppeteer.launch({ executablePath: findBrowserExecutable(), headless: true,
    userDataDir: path.join(scratch, 'browser'), args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    void (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || url.protocol.startsWith('http') && url.origin !== origin
      ? request.abort() : request.continue());
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#sidebar-body')?.textContent?.includes('CATALOG_INITIAL_FIXTURE'), { timeout: 60000 });
  let conditionalReads = 0;
  const first304 = new Promise(resolve => page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname === '/api/session-catalog' && !url.searchParams.has('cursor') && response.status() === 304) {
      conditionalReads++; resolve();
    }
  }));
  // Mutate immediately after an unchanged refresh, exercising the worst phase.
  await Promise.race([first304, wait(15000).then(() => { throw new Error('No conditional catalog refresh'); })]);
  const id = '22222222-2222-4222-8222-222222222221', marker = 'CATALOG_NEW_SESSION_FRESHNESS';
  const started = performance.now(); write(id, marker);
  await page.waitForFunction(text => document.querySelector('#sidebar-body')?.textContent?.includes(text),
    { polling: 10, timeout: 10000 }, marker);
  const latencyMs = performance.now() - started;
  assert(latencyMs <= 10000, `new session exceeded 10 s: ${latencyMs}`);
  const result = { ok: true, latencyMs, conditionalReads, providerHome: 'owned temporary root', artifact,
    node: process.version, buildId: fs.readFileSync(path.join(artifact, '.next/BUILD_ID'), 'utf8').trim() };
  if (resultPath) { assert(!fs.existsSync(resultPath), 'Refusing to overwrite raw fixture JSON'); fs.writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n'); }
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await stopServer();
  fs.rmSync(scratch, { recursive: true, force: true });
}

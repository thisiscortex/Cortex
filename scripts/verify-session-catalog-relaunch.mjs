import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-catalog-relaunch-'));
const providerRoot = path.join(root, 'provider');
const seedState = path.join(root, 'seed-state');
const baselineState = path.join(root, 'baseline-state');
const serverRoot = path.resolve(process.env.CORTEX_STANDALONE_ROOT || path.join(process.cwd(), '.next', 'standalone'));
const serverFile = path.join(serverRoot, 'server.js');
const nodeBinary = process.env.CORTEX_STANDALONE_NODE || process.execPath;
const RUNS = 20;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] || 0;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function launch(stateRoot) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const started = performance.now();
  const logs = [];
  const child = spawn(nodeBinary, [serverFile], {
    cwd: serverRoot,
    env: {
      ...process.env,
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      CORTEX_PROJECT_DIR: stateRoot,
      CORTEX_SESSION_CATALOG_TEST_MODE: '1',
      CORTEX_SESSION_CATALOG_TEST_ROOT: providerRoot,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.setEncoding('utf8').on('data', (chunk) => logs.push(String(chunk).slice(0, 1_000)));
  child.stderr.setEncoding('utf8').on('data', (chunk) => logs.push(String(chunk).slice(0, 1_000)));
  const deadline = Date.now() + 10_000;
  let response = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Standalone server exited early (${child.exitCode}).\n${logs.join('').slice(-2_000)}`);
    try {
      const candidate = await fetch(`${origin}/api/session-catalog?provider=codex&limit=100`, { cache: 'no-store', signal: AbortSignal.timeout(1_000) });
      if (candidate.status < 500) { response = candidate; break; }
    } catch { /* server is not listening yet */ }
    await wait(25);
  }
  if (!response) throw new Error(`Timed out waiting for standalone catalog.\n${logs.join('').slice(-2_000)}`);
  const body = await response.json();
  const elapsed = performance.now() - started;
  return { child, body, elapsed, logs };
}

async function stop(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), wait(3_000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

assert.equal(fs.existsSync(serverFile), true, `Standalone server is missing at ${serverFile}`);
fs.mkdirSync(seedState, { recursive: true, mode: 0o700 });
const sessions = path.join(providerRoot, 'codex', 'sessions', '2026', '09');
fs.mkdirSync(sessions, { recursive: true, mode: 0o700 });
const id = '00000000-0000-4000-8000-00000000cafe';
fs.writeFileSync(path.join(sessions, `rollout-${id}.jsonl`), [
  JSON.stringify({ type: 'turn_context', payload: { session_id: id, cwd: '/fixture/catalog-relaunch', model: 'fixture' } }),
  JSON.stringify({ type: 'response_item', payload: { role: 'user', content: 'Relaunch snapshot title' } }),
].join('\n') + '\n');

try {
  const seedPort = await freePort();
  const seedOrigin = `http://127.0.0.1:${seedPort}`;
  const seedLogs = [];
  const seed = spawn(nodeBinary, [serverFile], {
    cwd: serverRoot,
    env: {
      ...process.env,
      PORT: String(seedPort), HOSTNAME: '127.0.0.1', CORTEX_PROJECT_DIR: seedState,
      CORTEX_SESSION_CATALOG_TEST_MODE: '1', CORTEX_SESSION_CATALOG_TEST_ROOT: providerRoot,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  seed.stdout.setEncoding('utf8').on('data', (chunk) => seedLogs.push(String(chunk).slice(0, 1_000)));
  seed.stderr.setEncoding('utf8').on('data', (chunk) => seedLogs.push(String(chunk).slice(0, 1_000)));
  try {
    const deadline = Date.now() + 10_000;
    let seeded = null;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`${seedOrigin}/api/session-catalog?provider=codex&limit=100&refresh=1`, { signal: AbortSignal.timeout(1_000) });
        if (response.ok) { seeded = await response.json(); break; }
      } catch { /* starting */ }
      await wait(25);
    }
    assert(seeded, `Could not seed standalone snapshot.\n${seedLogs.join('').slice(-2_000)}`);
    assert.equal(seeded.totalRows, 1);
    assert.equal(seeded.rows[0]?.title, 'Relaunch snapshot title');
  } finally {
    await stop(seed);
  }

  fs.cpSync(seedState, baselineState, { recursive: true });
  fs.renameSync(path.join(providerRoot, 'codex'), path.join(providerRoot, 'codex-offline'));
  const samples = [];
  for (let run = 0; run < RUNS; run += 1) {
    const runState = path.join(root, `run-${run}`);
    fs.cpSync(baselineState, runState, { recursive: true });
    const launched = await launch(runState);
    try {
      assert.equal(launched.body.totalRows, 1, `relaunch ${run} lost its cached row while provider root was offline`);
      assert.equal(launched.body.rows[0]?.sessionId, id);
      assert.equal(launched.body.rows[0]?.title, 'Relaunch snapshot title');
      samples.push(launched.elapsed);
    } finally {
      await stop(launched.child);
    }
  }
  const p50 = percentile(samples, 0.5);
  const p95 = percentile(samples, 0.95);
  assert.ok(p95 <= 4_000, `standalone process-to-cached-row p95 ${p95.toFixed(2)} ms exceeded 4 s`);
  console.log(JSON.stringify({ ok: true, runs: RUNS, node: process.version, serverNode: nodeBinary, providerOffline: true, p50Ms: p50, p95Ms: p95, firstMs: samples[0] }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

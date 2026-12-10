import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-two-codex-live-'));
const stateRoot = path.join(scratch, 'state');
const cwd = path.join(scratch, 'workspace');
fs.mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)] || 0;

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForServer(origin, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Next server exited early (${child.exitCode}).`);
    try {
      const response = await fetch(`${origin}/api/status`, { signal: AbortSignal.timeout(1_000) });
      if (response.status < 500) return;
    } catch { /* server is still starting */ }
    await sleep(200);
  }
  throw new Error('Timed out waiting for the built Next server.');
}

async function readNdjson(response, onEvent) {
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing NDJSON response body.');
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) onEvent(JSON.parse(line));
      newline = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer.trim()));
}

async function postTurn(url, body, events) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cortex-meta-model-api': '1' },
    body: JSON.stringify(body),
  });
  await readNdjson(response, (value) => events.push(value));
  const done = [...events].reverse().find((value) => value.type === 'done');
  const stopped = events.some((value) => value.type === 'stopped');
  if (!done && !stopped) {
    const failure = events.find((value) => value.type === 'error' || value.type === 'auth_required');
    throw new Error(failure?.error || 'Turn ended without done/stopped.');
  }
  return { done, stopped };
}

async function seed(origin, marker) {
  const events = [];
  const result = await postTurn(`${origin}/api/session/new`, {
    message: `Reply with exactly ${marker}. Do not use tools.`,
    provider: 'codex',
    cwd,
    permissionMode: 'full',
    model: 'gpt-6-astra',
    reasoning: 'low',
  }, events);
  assert(result.done?.sessionId && result.done?.slug, `Seed ${marker} did not return a session identity.`);
  assert.equal(String(result.done.reply).trim(), marker);
  return { sessionId: result.done.sessionId, slug: result.done.slug };
}

function existingUrl(origin, identity) {
  return `${origin}/api/session/${encodeURIComponent(identity.slug)}/${encodeURIComponent(identity.sessionId)}?provider=codex`;
}

async function snapshot(origin, identity) {
  const started = performance.now();
  const response = await fetch(`${origin}/api/session/live-turn?provider=codex&slug=${encodeURIComponent(identity.slug)}&sessionId=${encodeURIComponent(identity.sessionId)}`, { cache: 'no-store' });
  const elapsed = performance.now() - started;
  assert.equal(response.status, 200);
  return { elapsed, body: await response.json() };
}

async function passiveReconnect(origin, identity, from) {
  const controller = new AbortController();
  const response = await fetch(`${origin}/api/session/live-turn?provider=codex&slug=${encodeURIComponent(identity.slug)}&sessionId=${encodeURIComponent(identity.sessionId)}&from=${from}`, {
    headers: { accept: 'application/x-ndjson' },
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body?.getReader();
  controller.abort();
  await reader?.cancel().catch(() => undefined);
}

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const serverLogs = [];
const server = spawn(process.execPath, [path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-H', '127.0.0.1', '-p', String(port)], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    CORTEX_PROJECT_DIR: stateRoot,
    CORTEX_CHAT_HUD: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.setEncoding('utf8').on('data', (chunk) => serverLogs.push(String(chunk).slice(0, 2_000)));
server.stderr.setEncoding('utf8').on('data', (chunk) => serverLogs.push(String(chunk).slice(0, 2_000)));

try {
  await waitForServer(origin, server);
  const a = await seed(origin, 'A_SEED_OK');
  const b = await seed(origin, 'B_SEED_OK');
  assert.notEqual(a.sessionId, b.sessionId);

  const eventsA = [];
  const eventsB = [];
  const longPrompt = (marker) => [
    'Do not read or modify any file.',
    'Use the shell tool to run exactly this command: sleep 310',
    `Only after that command exits, reply with exactly ${marker}.`,
  ].join('\n');
  const turnA = postTurn(existingUrl(origin, a), { message: longPrompt('A_FIVE_MIN_DONE') }, eventsA);
  const turnB = postTurn(existingUrl(origin, b), { message: longPrompt('B_FIVE_MIN_DONE') }, eventsB);

  const identityDeadline = Date.now() + 30_000;
  while (Date.now() < identityDeadline && (!eventsA.some((value) => value.type === 'turn') || !eventsB.some((value) => value.type === 'turn'))) await sleep(50);
  const turnIdA = eventsA.find((value) => value.type === 'turn')?.turnId;
  const turnIdB = eventsB.find((value) => value.type === 'turn')?.turnId;
  assert(turnIdA && turnIdB && turnIdA !== turnIdB, 'Concurrent turns did not publish distinct owner IDs.');

  for (let warmup = 0; warmup < 5; warmup += 1) {
    const current = warmup % 2 === 0 ? a : b;
    const observed = await snapshot(origin, current);
    assert.equal(observed.body.active, true, `Warmup session ${current.sessionId} stopped before measurement.`);
  }

  const latencyRuns = [[], [], []];
  let reconnects = 0;
  const began = Date.now();
  for (let sample = 0; sample < 300; sample += 1) {
    const current = sample % 2 === 0 ? a : b;
    const observed = await snapshot(origin, current);
    latencyRuns[Math.floor(sample / 100)].push(observed.elapsed);
    assert.equal(observed.body.active, true, `Session ${current.sessionId} stopped before the five-minute mark.`);
    if (sample % 34 === 0) {
      await passiveReconnect(origin, current, String(observed.body.newestSeq));
      reconnects += 1;
      const after = await snapshot(origin, current);
      assert.equal(after.body.active, true, 'Passive reconnect stopped the owner.');
    }
    const nextSampleAt = began + ((sample + 1) * 1_000);
    await sleep(Math.max(0, nextSampleAt - Date.now()));
  }

  const stopStarted = performance.now();
  const stopResponse = await fetch(`${existingUrl(origin, a).replace(/\?/, '/interrupt?')}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnId: turnIdA }),
  });
  const stopAckMs = performance.now() - stopStarted;
  assert.equal(stopResponse.status, 200);
  assert.equal((await stopResponse.json()).ok, true);

  const [resultA, resultB] = await Promise.all([turnA, turnB]);
  assert.equal(resultA.stopped, true);
  assert.equal(eventsA.filter((value) => value.type === 'stopped').length, 1);
  assert.equal(resultB.done?.reply?.trim(), 'B_FIVE_MIN_DONE');
  assert.equal(eventsB.some((value) => value.type === 'stopped'), false);
  assert.equal(eventsB.find((value) => value.type === 'done')?.sessionId, b.sessionId);

  const latencies = latencyRuns.flat();
  const runSummaries = latencyRuns.map((run, index) => ({
    run: index + 1,
    samples: run.length,
    p50Ms: percentile(run, 0.5),
    p95Ms: percentile(run, 0.95),
    p99Ms: percentile(run, 0.99),
  }));
  for (const run of runSummaries) {
    assert.equal(run.samples, 100);
    assert.ok(run.p95Ms < 20, `Observer HTTP run ${run.run} p95 ${run.p95Ms.toFixed(2)} ms exceeded 20 ms.`);
    assert.ok(run.p99Ms < 50, `Observer HTTP run ${run.run} p99 ${run.p99Ms.toFixed(2)} ms exceeded 50 ms.`);
  }
  const p95 = percentile(latencies, 0.95);
  const p99 = percentile(latencies, 0.99);
  assert.ok(p95 < 20, `Observer HTTP p95 ${p95.toFixed(2)} ms exceeded 20 ms.`);
  assert.ok(p99 < 50, `Observer HTTP p99 ${p99.toFixed(2)} ms exceeded 50 ms.`);
  assert.ok(stopAckMs < 100, `Stop acknowledgement ${stopAckMs.toFixed(2)} ms exceeded 100 ms.`);
  console.log(JSON.stringify({
    ok: true,
    durationMs: Date.now() - began,
    sessionA: a.sessionId,
    sessionB: b.sessionId,
    turnA: turnIdA,
    turnB: turnIdB,
    switches: latencies.length,
    reconnects,
    httpSamples: latencies.length,
    httpRuns: runSummaries,
    httpP95Ms: p95,
    httpP99Ms: p99,
    stopAckMs,
    bReply: resultB.done.reply,
  }));
} catch (error) {
  const tail = serverLogs.join('').slice(-4_000);
  throw new Error(`${error instanceof Error ? error.stack || error.message : String(error)}\nServer tail:\n${tail}`);
} finally {
  if (server.exitCode === null) server.kill('SIGTERM');
  await Promise.race([new Promise((resolve) => server.once('exit', resolve)), sleep(5_000)]).catch(() => undefined);
  if (server.exitCode === null) server.kill('SIGKILL');
  fs.rmSync(scratch, { recursive: true, force: true });
}

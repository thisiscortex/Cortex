#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { disposeAppServerPool, runAppServerTurn } from '../lib/engines/codex-app-server';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-retries-'));
const fixture = path.join(root, 'mock-codex.js');
const retryLog = path.join(root, 'retry.ndjson');
fs.writeFileSync(fixture, `
const fs = require('node:fs');
const readline = require('node:readline');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') return send({ id: message.id, result: {} });
  if (message.method === 'thread/start') return send({ id: message.id, result: { thread: { id: 'retry-thread' } } });
  if (message.method !== 'turn/start') return;
  send({ id: message.id, result: { turn: { id: 'retry-turn' } } });
  fs.appendFileSync(process.env.RETRY_LOG, 'retry\\n');
  send({ method: 'error', params: { threadId: 'retry-thread', turnId: 'retry-turn', willRetry: true, error: { message: 'Reconnecting... 1/5', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 503 } } } } });
  if (process.env.RETRY_MODE === 'terminal') return send({ method: 'error', params: { threadId: 'retry-thread', turnId: 'retry-turn', willRetry: false, error: { message: 'terminal failure' } } });
  if (process.env.RETRY_MODE === 'failed-turn') return send({ method: 'turn/completed', params: { turn: { id: 'retry-turn', status: 'failed', error: { message: 'failed after retry' } } } });
  if (process.env.RETRY_MODE === 'hang') return;
  // Codex can emit one more, empty final_answer after the real one (a sub-agent's late report starts another round).
  const emptyFinal = { type: 'agentMessage', phase: 'final_answer', text: '' };
  if (process.env.RETRY_MODE === 'trailing-empty') return setTimeout(() => {
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text: 'real answer' } } });
    send({ method: 'item/completed', params: { item: emptyFinal } });
    send({ method: 'turn/completed', params: { turn: { id: 'retry-turn', status: 'completed' } } });
  }, 20);
  if (process.env.RETRY_MODE === 'commentary-then-empty') return setTimeout(() => {
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'commentary', text: 'progress note' } } });
    send({ method: 'item/completed', params: { item: emptyFinal } });
    send({ method: 'turn/completed', params: { turn: { id: 'retry-turn', status: 'completed' } } });
  }, 20);
  if (process.env.RETRY_MODE === 'only-empty') return setTimeout(() => {
    send({ method: 'item/completed', params: { item: { ...emptyFinal, text: '  \\n ' } } });
    send({ method: 'turn/completed', params: { turn: { id: 'retry-turn', status: 'completed' } } });
  }, 20);
  setTimeout(() => {
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text: 'recovered reply' } } });
    send({ method: 'turn/completed', params: { turn: { id: 'retry-turn', status: 'completed' } } });
  }, 20);
});
`);

async function run(mode: string, options: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  disposeAppServerPool({ emergency: true });
  fs.rmSync(retryLog, { force: true });
  return runAppServerTurn({ binPath: process.execPath, binArgsPrefix: [fixture], cwd: root, prompt: 'retry diagnostic', env: { RETRY_MODE: mode, RETRY_LOG: retryLog }, ...options });
}

async function waitForRetry(): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    if (fs.existsSync(retryLog) && fs.readFileSync(retryLog, 'utf8').includes('retry')) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('mock app-server did not emit its retry notification');
}

try {
  const success = await run('success');
  assert.equal(success.sessionId, 'retry-thread');
  assert.equal(success.reply, 'recovered reply', 'retry notices must wait for terminal completion');

  assert.equal((await run('trailing-empty')).reply, 'real answer', 'an empty final_answer after the real one must not erase it');
  assert.equal((await run('commentary-then-empty')).reply, 'progress note', 'an empty final_answer falls back to the last non-empty agent text');
  await assert.rejects(run('only-empty'), (error: any) => error?.status === 502 && /finished without a reply/.test(error.message),
    'a turn whose every message is empty still fails as having no reply');

  await assert.rejects(run('terminal'), /terminal failure/, 'a non-retry error remains terminal');
  await assert.rejects(run('failed-turn'), /failed after retry/, 'a failed terminal turn remains terminal after retry');
  const timedOut = run('hang', { timeoutMs: 200 });
  await waitForRetry();
  await assert.rejects(timedOut, (error: any) => error?.status === 504,
    'timeout remains terminal while app-server is retrying');

  const controller = new AbortController();
  const stopped = run('hang', { signal: controller.signal });
  await waitForRetry();
  controller.abort();
  await assert.rejects(stopped, /stop|abort|interrupt/i, 'Stop remains terminal while app-server is retrying');
} finally {
  disposeAppServerPool({ emergency: true });
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('Codex app-server retry notification verification passed.');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireContextCompaction, isContextCompactionActive } from '../lib/context-control-registry';
import { CONTEXT_CAPABILITIES } from '../lib/context-compaction';
import { runAppServerCompaction } from '../lib/engines/codex-app-server';
import { createCodexRolloutReader } from '../lib/engines/codex';
import { compactGrokAcpTurn } from '../lib/grok-acp-runner';
import { compactKimiAcpTurn } from '../lib/kimi-acp-runner';
import type { ContextStatus } from '../lib/engines/types';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

async function verifyLock(): Promise<void> {
  const release = acquireContextCompaction('codex', 'context-lock');
  assert.equal(isContextCompactionActive('codex', 'context-lock'), true);
  assert.throws(
    () => acquireContextCompaction('codex', 'context-lock'),
    (error: any) => error?.code === 'context_compaction_in_progress' && error?.status === 409,
  );
  assert.equal(isContextCompactionActive('local', 'context-lock'), false);
  release();
  assert.equal(isContextCompactionActive('codex', 'context-lock'), false);
}

async function verifyCodexRpc(directory: string): Promise<void> {
  const capture = path.join(directory, 'codex.json');
  const fake = createNodeCliFixture(directory, 'fake-codex', `
const fs = require('node:fs');
const readline = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const methods = [];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  methods.push(message.method);
  fs.writeFileSync(process.env.CAPTURE, JSON.stringify(methods));
  if (message.method === 'initialize') return send({ id: message.id, result: {} });
  if (message.method === 'thread/resume') {
    return send({ id: message.id, result: { thread: { id: message.params.threadId } } });
  }
  if (message.method === 'thread/compact/start') {
    send({ id: message.id, result: {} });
    return setTimeout(() => {
      const turn = { id: 'compact-turn', status: 'completed', error: null };
      send({ method: 'turn/started', params: { threadId: message.params.threadId, turn: { ...turn, status: 'inProgress' } } });
      send({ method: 'thread/tokenUsage/updated', params: { threadId: message.params.threadId, tokenUsage: { last: { totalTokens: 1234 }, modelContextWindow: 8192 } } });
      send({ method: 'turn/completed', params: { threadId: message.params.threadId, turn } });
    }, 25);
  }
});`);
  const result = await runAppServerCompaction({
    binPath: fake.binPath,
    binArgsPrefix: fake.binArgsPrefix,
    cwd: directory,
    sessionId: 'codex-context-session',
    env: { CAPTURE: capture },
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(capture, 'utf8')), [
    'initialize',
    'initialized',
    'thread/resume',
    'thread/compact/start',
  ]);
  assert.equal(result.status?.usedTokens, 1234);
  assert.equal(result.status?.limitTokens, 8192);
}

async function verifyCodexRolloutContext(directory: string): Promise<void> {
  const sessionsDir = path.join(directory, 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const sessionId = '11111111-2222-4333-8444-555555555555';
  const rollout = path.join(sessionsDir, `rollout-2026-07-30T00-00-00-${sessionId}.jsonl`);
  fs.writeFileSync(rollout, [
    JSON.stringify({ type: 'session_meta', payload: { id: sessionId, cwd: directory } }),
    JSON.stringify({
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: { total_tokens: 43_210 },
          model_context_window: 272_000,
        },
      },
    }),
  ].join('\n') + '\n');
  const reader = createCodexRolloutReader(sessionsDir);
  const status = reader.getContextStatus('', sessionId);
  assert.equal(status?.source, 'provider');
  assert.equal(status?.usedTokens, 43_210);
  assert.equal(status?.limitTokens, 272_000);
}

async function verifyContextRouteCapabilities(): Promise<void> {
  const { getEngine } = await import('../lib/engines');
  const { GET } = await import('../app/api/session/[slug]/[sessionId]/context/route');
  const engine = getEngine('codex');
  const originalStatus = engine.getContextStatus;
  const originalRead = engine.readSession;
  let status: ContextStatus | null = null;
  let reads = 0;
  engine.getContextStatus = () => status;
  engine.readSession = () => { reads += 1; return { title: null, messages: [] }; };
  const request = () => GET(new Request('http://localhost/context?provider=codex'), {
    params: Promise.resolve({ slug: 'fixture', sessionId: 'fixture' }),
  }).then((response) => response.json());
  try {
    assert.equal((await request()).context.canCompact, true, 'The provider fallback retains supported manual compaction');
    status = { usedTokens: 25000, limitTokens: 1000000, source: 'provider', canCompact: true, automaticCompaction: true };
    reads = 0;
    assert.equal((await request()).context.canCompact, true);
    assert.equal(reads, 0, 'Authoritative context status must not load the full transcript');
    status = { ...status, canCompact: false, automaticCompaction: false, unsupportedReason: 'Provider owns this session.' };
    const restricted = (await request()).context;
    assert.equal(restricted.usedTokens, 25000);
    assert.equal(restricted.canCompact, false, 'A session restriction must narrow the provider capability');
    assert.equal(restricted.automaticCompaction, false);
    assert.equal(restricted.unsupportedReason, 'Provider owns this session.');
    status = { ...status, source: 'transcript-estimate' };
    assert.equal((await request()).context.canCompact, false, 'Estimated token usage must retain session restrictions');
  } finally {
    engine.getContextStatus = originalStatus;
    engine.readSession = originalRead;
  }
}

async function verifyAcpCommand(
  directory: string,
  name: string,
  invoke: (binPath: string, cwd: string, binArgsPrefix: readonly string[]) => Promise<{ sessionId: string }>,
  expected: string,
): Promise<void> {
  const capture = path.join(directory, `${name}.json`);
  const fake = createNodeCliFixture(directory, `fake-${name}`, `
const fs = require('node:fs');
const readline = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') return send({ id: message.id, result: { _meta: { availableCommands: [{ name: 'compact' }] } } });
  if (message.method === 'session/load' || message.method === 'session/resume') return send({ id: message.id, result: { sessionId: message.params.sessionId } });
  if (message.method === 'session/prompt') {
    fs.writeFileSync(process.env.CAPTURE, JSON.stringify(message.params));
    return send({ id: message.id, result: { stopReason: 'end_turn' } });
  }
});`);
  const previousCapture = process.env.CAPTURE;
  process.env.CAPTURE = capture;
  let result: { sessionId: string };
  try {
    result = await invoke(fake.binPath, directory, fake.binArgsPrefix);
  } finally {
    if (previousCapture === undefined) delete process.env.CAPTURE;
    else process.env.CAPTURE = previousCapture;
  }
  assert.equal(result.sessionId, 'context-session');
  assert.equal(JSON.parse(fs.readFileSync(capture, 'utf8')).prompt[0].text, expected);
}

async function main(): Promise<void> {
  assert.deepEqual(Object.keys(CONTEXT_CAPABILITIES).sort(), ['antigravity', 'claude', 'codex', 'grok', 'kimi', 'local', 'meta']);
  assert.equal(CONTEXT_CAPABILITIES.codex.manual, true);
  assert.equal(CONTEXT_CAPABILITIES.meta.manual, true);
  assert.equal(CONTEXT_CAPABILITIES.meta.automatic, true);
  assert.equal(CONTEXT_CAPABILITIES.local.manual, true);
  assert.equal(CONTEXT_CAPABILITIES.antigravity.manual, false);
  await verifyLock();
  await verifyContextRouteCapabilities();

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-context-compaction-'));
  const previousCapture = process.env.CAPTURE;
  process.env.CAPTURE = path.join(directory, 'acp.json');
  try {
    await verifyCodexRpc(directory);
    await verifyCodexRolloutContext(directory);
    await verifyAcpCommand(directory, 'grok', (binPath, cwd, binArgsPrefix) => compactGrokAcpTurn({
      binPath,
      binArgsPrefix,
      cwd,
      sessionId: 'context-session',
      focus: 'keep the API contract',
    }), '/compact keep the API contract');
    await verifyAcpCommand(directory, 'kimi', (binPath, cwd, binArgsPrefix) => compactKimiAcpTurn({
      binPath,
      binArgsPrefix,
      cwd,
      sessionId: 'context-session',
      focus: 'keep the API contract',
    }), '/compact keep the API contract');
  } finally {
    if (previousCapture === undefined) delete process.env.CAPTURE;
    else process.env.CAPTURE = previousCapture;
    await removeVerifierTempDir(directory);
  }
  console.log('Context compaction verification passed.');
}

await main();

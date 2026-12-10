import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAgyTranscript } from '../lib/antigravity-store';
import { withRuntimeMemory } from '../lib/browser-memory';
import { createCodexRolloutReader } from '../lib/engines/codex';
import type { Engine } from '../lib/engines/types';
import { handleGoalAwareTurn, turnDoneEvent } from '../lib/goal-loop';
import { readGrokTranscript } from '../lib/grok-store';
import { compileSessionForkBootstrap } from '../lib/session-fork/context';
import { readCliSession } from '../lib/sessions';
import { assistantTurnModels, normalizeTurnModel } from '../lib/turn-model';
import type { ChatMessageUsage } from '../lib/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-turn-models-'));

function usage(model: string): ChatMessageUsage {
  return {
    model,
    tokens: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheWrite: 0,
      total: 2,
    },
    costUsd: null,
  };
}

function verifyNormalization(): void {
  assert.equal(normalizeTurnModel('  model\n\u0000name  '), 'model name');
  assert.equal(normalizeTurnModel('   '), undefined);
  assert.equal(normalizeTurnModel('unknown-codex-model'), undefined);
  const bounded = normalizeTurnModel('x'.repeat(800));
  assert.equal(bounded?.length, 512);
  assert.ok(bounded?.endsWith('…'));
  assert.deepEqual(assistantTurnModels([
    { role: 'assistant', text: 'one', model: ' model-a ' },
    { role: 'assistant', text: 'two', usage: usage('model-a') },
    { role: 'assistant', text: 'three', model: 'model-b', usage: usage('ignored-usage-model') },
  ]), ['model-a', 'model-b']);
  assert.deepEqual(assistantTurnModels([{
    role: 'assistant',
    text: 'estimated fallback',
    usage: { ...usage('guessed-model'), estimated: true },
  }]), []);
  console.log('✓ model metadata is normalized, bounded, and de-duplicated in order');
}

async function verifyDoneEvents(): Promise<void> {
  assert.deepEqual(turnDoneEvent({
    slug: 'project',
    sessionId: 'session',
    reply: 'done',
    model: '  test\nmodel ',
  }), {
    type: 'done',
    slug: 'project',
    sessionId: 'session',
    reply: 'done',
    model: 'test model',
  });
  assert.equal('model' in turnDoneEvent({ slug: 'project', sessionId: 'session', reply: 'done' }), false);

  const events: any[] = [];
  const fakeEngine: Engine = {
    kind: 'codex',
    listProjects: () => [],
    readSession: () => ({ title: null, messages: [] }),
    runTurn: async () => { throw new Error('Synthetic goal status must not call the provider'); },
    getGoal: async () => null,
  };
  await handleGoalAwareTurn({
    providerKind: 'codex',
    message: '/goal',
    initialPrompt: '/goal',
    sessionIdHint: 'existing-session',
    engine: fakeEngine,
    runTurn: async () => { throw new Error('Synthetic goal status must not run a turn'); },
    send: (event) => events.push(event),
  });
  const done = events.find((event) => event.type === 'done');
  assert.ok(done);
  assert.equal('model' in done, false);
  console.log('✓ real done events carry models while synthetic goal replies remain model-free');
}

function verifyClaudeParser(): void {
  const project = path.join(root, 'claude-project');
  fs.mkdirSync(project, { recursive: true });
  const file = path.join(project, 'session.jsonl');
  fs.writeFileSync(file, [
    { type: 'user', message: { content: 'hello' }, timestamp: '2026-07-16T00:00:00.000Z' },
    {
      type: 'assistant',
      message: {
        model: 'claude-fixture-model',
        content: [{ type: 'text', text: 'done' }],
      },
      timestamp: '2026-07-16T00:00:01.000Z',
    },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  const assistant = readCliSession(file).messages.find((message) => message.role === 'assistant');
  assert.equal(assistant?.model, 'claude-fixture-model');
  assert.equal(assistant?.usage, undefined);
  console.log('✓ Claude transcript keeps model identity without usage');
}

function verifyCodexParser(): void {
  const sessionsDir = path.join(root, 'codex-sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const file = path.join(sessionsDir, `rollout-2026-07-16-${sessionId}.jsonl`);
  fs.writeFileSync(file, [
    {
      timestamp: '2026-07-16T00:00:00.000Z',
      type: 'turn_context',
      payload: { type: 'turn_context', cwd: root, model: 'gpt-fixture-model', session_id: sessionId },
    },
    {
      timestamp: '2026-07-16T00:00:01.000Z',
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: 'done' }],
      },
    },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  const reader = createCodexRolloutReader(sessionsDir);
  const assistant = reader.readSession('', sessionId).messages.find((message) => message.role === 'assistant');
  assert.equal(assistant?.model, 'gpt-fixture-model');
  assert.equal(assistant?.usage, undefined);
  console.log('✓ Codex/Local rollout parsing carries turn-context model without usage');
}

function verifyAntigravityParser(): void {
  const file = path.join(root, 'antigravity.jsonl');
  const visibleRequest = 'Continue from the parent without showing host context.';
  const forkBootstrap = compileSessionForkBootstrap({
    forkId: 'fork_antigravity_runtime_context',
    messages: [
      { role: 'user', text: 'Remember the inherited canary.' },
      { role: 'assistant', text: 'Inherited canary: cobalt-orchid.' },
    ],
    targetInputTokens: 2_000,
  }).text;
  // Production wraps the fork archive in the route, then Antigravity wraps the
  // resulting prompt again with its stable system guidance before `agy -p`.
  const persistedPrompt = withRuntimeMemory(
    withRuntimeMemory(visibleRequest, forkBootstrap),
    'Stable Cortex system guidance for Antigravity.',
  );
  fs.writeFileSync(file, [
    { source: 'USER', type: 'USER_INPUT', content: `<USER_REQUEST>${persistedPrompt}</USER_REQUEST>` },
    { source: 'MODEL', type: 'ASSISTANT_RESPONSE', model_label: 'Gemini Fixture (High)', content: 'done' },
  ].map((entry) => JSON.stringify(entry)).join('\n'));
  const messages = readAgyTranscript(file);
  const user = messages.find((message) => message.role === 'user');
  assert.equal(user?.text, visibleRequest);
  assert.doesNotMatch(user?.text || '', /CORTEX_(?:RUNTIME_MEMORY|FORK_ARCHIVE)/);
  const assistant = messages.find((message) => message.role === 'assistant');
  assert.equal(assistant?.model, 'Gemini Fixture (High)');

  const plainFile = path.join(root, 'antigravity-plain.jsonl');
  fs.writeFileSync(plainFile, JSON.stringify({
    source: 'USER', type: 'USER_INPUT', content: '<USER_REQUEST>hello</USER_REQUEST>',
  }));
  assert.equal(readAgyTranscript(plainFile).find((message) => message.role === 'user')?.text, 'hello');

  const legacyFile = path.join(root, 'antigravity-legacy-memory.jsonl');
  fs.writeFileSync(legacyFile, JSON.stringify({
    source: 'USER',
    type: 'USER_INPUT',
    content: '<USER_REQUEST>--- CORTEX_BROWSER_MEMORY_START ---\nlegacy hidden context\n--- CORTEX_BROWSER_MEMORY_END ---\nvisible legacy request</USER_REQUEST>',
  }));
  assert.equal(readAgyTranscript(legacyFile).find((message) => message.role === 'user')?.text, 'visible legacy request');

  const malformedFile = path.join(root, 'antigravity-malformed-memory.jsonl');
  const malformedRequest = '--- CORTEX_RUNTIME_MEMORY_START ---\nunclosed user text';
  fs.writeFileSync(malformedFile, JSON.stringify({
    source: 'USER', type: 'USER_INPUT', content: `<USER_REQUEST>${malformedRequest}</USER_REQUEST>`,
  }));
  assert.equal(readAgyTranscript(malformedFile).find((message) => message.role === 'user')?.text, malformedRequest);

  const unknownFile = path.join(root, 'antigravity-unknown.jsonl');
  fs.writeFileSync(unknownFile, JSON.stringify({ source: 'MODEL', type: 'ASSISTANT_RESPONSE', content: 'done' }));
  const unknownAssistant = readAgyTranscript(unknownFile).find((message) => message.role === 'assistant');
  assert.equal(unknownAssistant?.model, undefined);
  assert.deepEqual(assistantTurnModels(unknownAssistant ? [unknownAssistant] : []), []);
  console.log('✓ Antigravity transcript hides fork/runtime wrappers and carries the active step model');
}

function verifyGrokParser(): void {
  const file = path.join(root, 'grok.jsonl');
  fs.writeFileSync(file, JSON.stringify({
    type: 'assistant',
    model_id: 'grok-fixture-model',
    content: 'done',
  }));
  const assistant = readGrokTranscript(file).find((message) => message.role === 'assistant');
  assert.equal(assistant?.model, 'grok-fixture-model');
  assert.equal(assistant?.usage, undefined);
  console.log('✓ Grok transcript keeps model identity without usage');
}

try {
  verifyNormalization();
  await verifyDoneEvents();
  verifyClaudeParser();
  verifyCodexParser();
  verifyAntigravityParser();
  verifyGrokParser();
  console.log('Turn-model disclosure verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

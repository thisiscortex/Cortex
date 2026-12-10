import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCodexRolloutReader } from '../lib/engines/codex';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-external-codex-live-'));
const sessionsDir = path.join(root, 'sessions');
const sessionId = '22222222-2222-4222-8222-222222222222';
const rollout = path.join(sessionsDir, `rollout-2026-07-16-${sessionId}.jsonl`);

function append(...entries: unknown[]): void {
  const prefix = fs.existsSync(rollout) && fs.statSync(rollout).size > 0 ? '\n' : '';
  fs.appendFileSync(rollout, prefix + entries.map((entry) => JSON.stringify(entry)).join('\n'));
}

function event(type: string, extra: Record<string, unknown> = {}): unknown {
  return {
    timestamp: new Date().toISOString(),
    type: 'event_msg',
    payload: { type, ...extra },
  };
}

function response(payload: Record<string, unknown>): unknown {
  return {
    timestamp: new Date().toISOString(),
    type: 'response_item',
    payload,
  };
}

try {
  fs.mkdirSync(sessionsDir, { recursive: true });
  append(
    {
      timestamp: '2026-07-16T00:00:00.000Z',
      type: 'turn_context',
      payload: { cwd: root, model: 'gpt-live-fixture', session_id: sessionId },
    },
    response({
      type: 'message',
      role: 'user',
      content: [{
        type: 'input_text',
        text: [
          '<recommended_plugins>',
          'Here is a list of plugins that are available but not installed.',
          '</recommended_plugins># AGENTS.md instructions for /fixture/project',
          '',
          '<INSTRUCTIONS>',
          '# Fixture agent guide',
          '</INSTRUCTIONS>',
          '<environment_context>',
          '  <cwd>/fixture/project</cwd>',
          '</environment_context>',
        ].join('\n'),
      }],
    }),
    response({
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: 'Follow this task' }],
    }),
    event('task_started', { turn_id: 'turn-one' }),
    event('agent_reasoning', { text: 'Inspecting the external task' }),
    event('token_count', { info: {} }),
    response({
      type: 'message',
      role: 'assistant',
      phase: 'commentary',
      content: [{ type: 'output_text', text: 'I am checking the files.' }],
    }),
    response({ type: 'custom_tool_call', name: 'functions.exec', input: { cmd: 'rg live' } }),
    event('token_count', { info: {} }),
    response({
      type: 'reasoning',
      summary: [{ type: 'summary_text', text: 'Repeated across turns' }],
      internal_chat_message_metadata_passthrough: { turn_id: 'turn-one' },
    }),
    event('task_started', { turn_id: 'turn-two' }),
    response({
      type: 'reasoning',
      summary: [{ type: 'summary_text', text: 'Inspecting the external task' }],
      encrypted_content: 'must-not-be-rendered',
      internal_chat_message_metadata_passthrough: { turn_id: 'turn-one' },
    }),
    response({
      type: 'reasoning',
      summary: [{ type: 'summary_text', text: 'Legacy summary fallback' }],
      internal_chat_message_metadata_passthrough: { turn_id: 'turn-two' },
    }),
    event('agent_reasoning', { text: 'Repeated across turns' }),
    response({
      type: 'reasoning',
      summary: [{ type: 'summary_text', text: 'Repeated across turns' }],
      internal_chat_message_metadata_passthrough: { turn_id: 'turn-two' },
    }),
    event('task_complete', { turn_id: 'turn-one' }),
  );

  const reader = createCodexRolloutReader(sessionsDir);
  const first = reader.readSession('', sessionId);
  assert.equal(first.messages.some((message) => message.text.includes('recommended_plugins')), false);
  assert.equal(first.messages.some((message) => message.text.includes('AGENTS.md instructions')), false);
  assert.equal(first.messages.find((message) => message.role === 'user')?.text, 'Follow this task');
  assert.equal(reader.listProjects()[0]?.sessions[0]?.title, 'Follow this task');
  assert.equal(first.activeTurn, true, 'a second unmatched task_started must keep the rollout active');
  assert.ok(first.revision);
  assert.deepEqual(
    first.messages.filter((message) => message.thinking).map((message) => message.thinking),
    ['Inspecting the external task', 'Repeated across turns', 'Legacy summary fallback', 'Repeated across turns'],
    'duplicates should collapse within one provider turn without removing identical reasoning from another turn',
  );
  assert.equal(first.messages.some((message) => message.thinking?.includes('must-not-be-rendered')), false);
  assert.equal(first.messages.some((message) => message.phase === 'commentary' && message.text === 'I am checking the files.'), true);
  assert.equal(first.messages.some((message) => message.toolUses?.some((tool) => tool.name === 'functions.exec')), true);
  assert.equal(first.messages.filter((message) => message.role === 'assistant').every((message) => message.model === 'gpt-live-fixture'), true);

  const firstRevision = first.revision;
  const firstMessageCount = first.messages.length;
  append(
    event('agent_reasoning', { text: 'Reading the changed rollout' }),
    event('task_complete', { turn_id: 'turn-two' }),
  );
  const completed = reader.readSession('', sessionId);
  assert.notEqual(completed.revision, firstRevision, 'a growing rollout must invalidate the cached revision');
  assert.ok(completed.messages.length > firstMessageCount, 'a reread must expose appended progress');
  assert.equal(completed.activeTurn, false);

  append(event('task_started', { turn_id: 'turn-three' }));
  assert.equal(reader.readSession('', sessionId).activeTurn, true);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 25 * 60 * 60 * 1000;
    assert.equal(
      reader.readSession('', sessionId).activeTurn,
      false,
      'a cached unmatched start must expire instead of disabling old sessions forever',
    );
  } finally {
    Date.now = realNow;
  }

  append(event('turn_aborted', { reason: 'interrupted' }));
  const aborted = reader.readSession('', sessionId);
  assert.equal(aborted.activeTurn, false, 'legacy abort rows without turn IDs must clear active lifecycle state');

  console.log('External Codex live transcript verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

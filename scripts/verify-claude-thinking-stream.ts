import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runClaudeTurn } from '../lib/engines/claude';
import type { TurnStreamEvent } from '../lib/engines/types';
import { applySessionStreamEvent, createInitialSessionStreamState } from '../lib/session-stream-reducer';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-thinking-'));
const fixture = createNodeCliFixture(root, 'claude-thinking', String.raw`
const fs = require('node:fs');
const args = process.argv.slice(2);
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
if (args[0] === 'auth') { emit({ loggedIn: true }); process.exit(0); }
const stream = (event) => emit({ type: 'stream_event', event });
const gate = async (index) => {
  const deadline = Date.now() + 4000;
  while (!fs.existsSync('ack-' + index)) {
    if (Date.now() > deadline) throw new Error('Thinking buffered before block stop: ' + index);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};
(async () => {
  const resumeAt = args.indexOf('--resume');
  const sessionId = resumeAt < 0 ? 'fixture-new-thinking' : args[resumeAt + 1];
  emit({ type: 'system', session_id: sessionId });
  stream({ type: 'message_start', message: { model: 'claude-fixture' } });
  stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: 'Reading ' } });
  await gate(1);
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'the ' } });
  await gate(2);
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'not-for-display' } });
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'repo.' } });
  await gate(3);
  stream({ type: 'content_block_stop', index: 0 });
  emit({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Reading the repo.' }] } });
  stream({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', name: 'Bash', id: 'tool-1', input: {} } });
  stream({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"ls","description":"Inspect docs"}' } });
  stream({ type: 'content_block_stop', index: 1 });
  stream({ type: 'message_start', message: {} });
  stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } });
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Checking again.' } });
  stream({ type: 'content_block_stop', index: 0 });
  stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Final reply' } });
  emit({ type: 'result', session_id: sessionId, result: 'Final reply' });
})().catch(error => { console.error(error.message); process.exitCode = 1; });
`);

try {
  for (const sessionId of [undefined, 'fixture-existing-thinking']) {
    const cwd = path.join(root, sessionId ? 'resumed' : 'new'); fs.mkdirSync(cwd);
    const events: TurnStreamEvent[] = [];
    let chunks = 0;
    let text = '';
    let observer = createInitialSessionStreamState();
    const result = await runClaudeTurn({ cwd, sessionId, prompt: 'fixture', permissionMode: 'full',
      onDelta: (chunk) => { text += chunk; },
      onEvent: (event) => {
        events.push(event);
        observer = applySessionStreamEvent(observer, event, '/fixture/approval').state;
        if (event.type === 'thinking') fs.writeFileSync(path.join(cwd, `ack-${++chunks}`), 'received');
      },
    }, { ...fixture, systemPromptSnapshotSupport: true });
    const thinking = events.filter((event) => event.type === 'thinking');
    assert.deepEqual(thinking.map((event) => event.text), ['Reading ', 'the ', 'repo.', 'Checking again.']);
    assert.ok(thinking[0].blockId);
    assert.equal(new Set(thinking.slice(0, 3).map((event) => event.blockId)).size, 1);
    assert.notEqual(thinking[0].blockId, thinking[3].blockId, 'block indexes reused in a new message must have new identities');
    assert.equal(observer.messages.map((message) => message.thinking || '').join(''), 'Reading the repo.Checking again.');
    assert.equal(events.filter((event) => event.type === 'tool').length, 1);
    assert.equal(text, 'Final reply');
    assert.equal(result.reply, text);
    assert.equal(result.sessionId, sessionId || 'fixture-new-thinking');
  }
  console.log('Claude new/resumed live thinking passes before block stop, with no stop/snapshot replay or signature leakage.');
} finally { await removeVerifierTempDir(root); }

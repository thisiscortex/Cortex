#!/usr/bin/env node
// Fake `codex app-server` for verify:session-side-chat. Records requests and
// answers turns: SLOW streams until `turn/interrupt`, CMD emits a command item,
// FAIL completes with status failed.
import fs from 'fs';

const record = process.env.FAKE_APP_SERVER_RECORD;
const log = (value) => { if (record) fs.appendFileSync(record, `${JSON.stringify(value)}\n`); };
log({ argv: process.argv.slice(2) });

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const note = (method, params) => send({ method, params });
const FORK = 'fork-thread';
let slow = null;
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
process.stdin.on('end', () => process.exit(0));

function handle(message) {
  if (message.id === undefined) return;
  log({ method: message.method, params: message.params });
  const reply = (result) => send({ id: message.id, result });
  switch (message.method) {
    case 'initialize': return reply({ userAgent: 'fake' });
    case 'thread/fork': return reply({ thread: { id: FORK, ephemeral: message.params.ephemeral, path: null } });
    case 'turn/interrupt':
      reply({});
      if (slow) { clearInterval(slow.timer); complete(slow.turnId, 'interrupted'); slow = null; }
      return;
    case 'turn/start': {
      const turnId = `turn-${Date.now()}`;
      reply({ turn: { id: turnId } });
      const text = message.params.input[0].text;
      const lastLine = text.split('\n').pop();
      note('turn/started', { threadId: FORK, turn: { id: turnId } });
      if (text.includes('SLOW')) {
        slow = { turnId, timer: setInterval(() => note('item/agentMessage/delta', { threadId: FORK, delta: '.' }), 20) };
        return;
      }
      if (text.includes('CMD')) note('item/started', { threadId: FORK, item: { type: 'commandExecution', command: 'cat notes.txt' } });
      note('item/started', { threadId: FORK, item: { type: 'agentMessage' } });
      note('item/agentMessage/delta', { threadId: FORK, delta: `echo: ${lastLine}` });
      // A notification for another thread must be ignored.
      note('item/agentMessage/delta', { threadId: 'parent', delta: 'LEAK' });
      complete(turnId, text.includes('FAIL') ? 'failed' : 'completed');
      return;
    }
    default: return send({ id: message.id, error: { code: -32601, message: 'method not found' } });
  }
}

function complete(turnId, status) {
  note('turn/completed', { threadId: FORK, turn: { id: turnId, status, ...(status === 'failed' ? { error: { message: 'model failed' } } : {}) } });
}

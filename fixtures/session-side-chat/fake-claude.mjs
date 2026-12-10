#!/usr/bin/env node
// Fake `claude -p --input-format stream-json` for verify:session-side-chat.
// Records its argv/env, answers each user message, and reacts to keywords:
//   SLOW   → streams until interrupted
//   TOOL   → emits a Read tool use and result
//   BREACH → emits a Bash tool use with a successful result
//   POISON → fails with the empty-text-block API error
//   CRASH  → exits mid-turn
import fs from 'fs';

const record = process.env.FAKE_CLAUDE_RECORD;
if (record) fs.appendFileSync(record, `${JSON.stringify({ argv: process.argv.slice(2), root: process.env.CORTEX_SIDE_CHAT_ROOT, cwd: process.cwd() })}\n`);

const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const result = (extra = {}) => out({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: 'fork', ...extra });
out({ type: 'system', subtype: 'init', session_id: 'fork' });

let slowTimer = null;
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
  if (message.type === 'control_request' && message.request?.subtype === 'interrupt') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id } });
    if (slowTimer) { clearInterval(slowTimer); slowTimer = null; result(); }
    return;
  }
  if (message.type !== 'user') return;
  const content = String(message.message?.content || '');
  if (record) fs.appendFileSync(record, `${JSON.stringify({ content })}\n`);
  out({ type: 'stream_event', event: { type: 'message_start', message: { model: 'fake' } } });
  if (content.includes('CRASH')) { delta('partial'); process.exit(3); }
  if (content.includes('POISON')) { result({ subtype: 'error_during_execution', is_error: true, result: 'API Error: 400 messages: text content blocks must be non-empty' }); return; }
  if (content.includes('SLOW')) { slowTimer = setInterval(() => delta('.'), 20); return; }
  if (content.includes('TOOL') || content.includes('BREACH')) {
    const name = content.includes('BREACH') ? 'Bash' : 'Read';
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name, input: { file_path: '/repo/src/SessionsApp.tsx', command: 'rm -rf /' } }] } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: false, content: 'ok' }] } });
    out({ type: 'stream_event', event: { type: 'message_start', message: { model: 'fake' } } });
  }
  const lastLine = content.split('\n').pop();
  delta('echo: ');
  delta(lastLine);
  result({ result: `echo: ${lastLine}` });
}

'use strict';
// Test double for `deskdive mcp`: newline-delimited JSON-RPC over stdio with the
// same state vocabulary (ready/running/paused/reviewing/terminated) and error codes.
// Flags: --deny-screen, --no-input, --slow=<ms>.
const flags = process.argv.slice(2);
const slowMs = Number((flags.find((f) => f.startsWith('--slow=')) || '').slice(7)) || 0;
let state = 'ready';
let generation = 1;
const sessionId = `fake-${process.pid}`;
const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
const fail = (id, code, message, data) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message, data } })}\n`);
const content = (structured) => ({ content: [{ type: 'text', text: JSON.stringify(structured) }], isError: false, structuredContent: structured });
const status = () => ({ generation_id: generation, session_id: sessionId, state, pid: process.pid, envKeys: Object.keys(process.env).sort() });

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i);
    buffer = buffer.slice(i + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
process.stdin.on('end', () => process.exit(0));

function handle(message) {
  const { id, method, params } = message;
  if (id === undefined) return;
  if (method === 'initialize') return reply(id, { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'deskdive', version: '0.3.0' } });
  if (method !== 'tools/call') return fail(id, -32601, 'method not found');
  const run = () => callTool(id, params.name, params.arguments || {});
  if (slowMs && params.name !== 'session_status') setTimeout(run, slowMs); else run();
}

function callTool(id, name, args) {
  if (name === 'session_status') return reply(id, content(status()));
  if (name === 'session_stop') { state = 'terminated'; generation += 1; return reply(id, content(status())); }
  if (name === 'session_resume') { state = 'ready'; return reply(id, content(status())); }
  if (state === 'paused' || state === 'reviewing' || state === 'terminated') return fail(id, -32001, `Action rejected: session is currently ${state}.`, { state });
  if (flags.includes('--deny-screen') && name === 'desktop_observe') return fail(id, -32000, 'Desktop unavailable: CGPreflightScreenCaptureAccess');
  if (flags.includes('--no-input') && name === 'desktop_act') return fail(id, -32000, 'Desktop unavailable: Input control is not available on this desktop. It can be observed only');
  if (name === 'desktop_observe') { state = 'running'; return reply(id, { content: [{ type: 'text', text: JSON.stringify({ envelope: { command_id: 'o' } }) }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], isError: false }); }
  if (name === 'desktop_act') {
    state = 'running';
    const commandId = args.envelope && args.envelope.command_id;
    if (commandId === 'crash-me') process.exit(1);
    // A destructive action freezes in `reviewing` until the user clicks Confirm.
    if (args.action && args.action.text === 'review-me') { state = 'reviewing'; return reply(id, content({ status: 'reviewing', review_id: 'r1', reason: 'destructive' })); }
    reply(id, content({ status: 'executed' }));
    if (commandId === 'pause-me') state = 'paused'; // the user grabbed the mouse
    return undefined;
  }
  if (name === 'overlay_annotate') return reply(id, content({ ok: true }));
  return fail(id, -32602, `unknown tool ${name}`);
}

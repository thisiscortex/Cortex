import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-antigravity-adapter-'));
const cwd = path.join(root, 'workspace');
const outside = path.join(root, 'outside');
const fake = path.join(root, 'fake-acp.mjs');
const argsFile = path.join(root, 'args.json');
const requestsFile = path.join(root, 'requests.json');
fs.mkdirSync(cwd);
fs.mkdirSync(outside);
fs.symlinkSync(outside, path.join(cwd, 'escape'));

fs.writeFileSync(fake, `
import fs from 'node:fs';
fs.writeFileSync(process.env.AGY_FAKE_ARGS_FILE, JSON.stringify(process.argv.slice(2)));
let buffer = '';
const requests = [];
process.stdin.setEncoding('utf8');
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, newline).trim(); buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.method) { requests.push(message); fs.writeFileSync(process.env.AGY_FAKE_REQUESTS_FILE, JSON.stringify(requests)); }
    if (message.method === 'initialize') send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    else if (message.method === 'session/new') send({ jsonrpc: '2.0', id: message.id, result: { sessionId: 'agy-fixture-session' } });
    else if (message.method === 'session/load') send({ jsonrpc: '2.0', id: message.id, result: { sessionId: message.params.sessionId } });
    else if (message.method === 'session/set_model') send({ jsonrpc: '2.0', id: message.id, result: {} });
    else if (message.method === 'session/prompt') {
      const prompt = JSON.stringify(message.params.prompt || []);
      const reply = prompt.includes('application-input') ? '{"text":"PROVIDER_OK","toolCalls":[]}' : 'safe antigravity reply';
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: message.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } } } });
      send({ jsonrpc: '2.0', id: message.id, result: { stopReason: 'end_turn' } });
    } else if (message.method === 'session/cancel') process.exit(0);
  }
});
`);

try {
  process.env.AGY_FAKE_ARGS_FILE = argsFile;
  process.env.AGY_FAKE_REQUESTS_FILE = requestsFile;
  const { antigravityMessengerPermission, runAntigravityMessengerTurn } = await import('../lib/antigravity-messenger-acp');
  const inside = { toolCall: { name: 'edit_file', input: { path: path.join(cwd, 'ledger.csv') } } };
  const escaped = { toolCall: { name: 'edit_file', input: { path: path.join(cwd, 'escape', 'secret.txt') } } };
  const shell = { toolCall: { name: 'terminal', input: { command: 'cat ~/.ssh/id_rsa' } } };
  assert.equal(antigravityMessengerPermission('contact', cwd, inside), 'deny');
  assert.equal(antigravityMessengerPermission('company', cwd, inside), 'allow');
  assert.equal(antigravityMessengerPermission('company', cwd, escaped), 'deny');
  assert.equal(antigravityMessengerPermission('company', cwd, shell), 'deny');
  assert.equal(antigravityMessengerPermission('company', cwd, { toolCall: { name: 'unknown' } }), 'deny');

  const fresh = await runAntigravityMessengerTurn({
    binPath: process.execPath, argsPrefix: [fake], cwd, readDirs: [outside],
    prompt: 'hello', systemPrompt: 'safe', scope: 'contact',
  });
  assert.equal(fresh.sessionId, 'agy-fixture-session');
  assert.equal(fresh.reply, 'safe antigravity reply');
  const args = JSON.parse(fs.readFileSync(argsFile, 'utf8')) as string[];
  for (const flag of ['acp', '--stdio', '--sandbox', '--process-per-session', '--include-default-customizations=false', '--disable-telemetry', '--add-dir']) {
    assert(args.includes(flag), `missing ${flag}`);
  }
  assert.equal(args.includes('--dangerously-skip-permissions'), false);

  const resumed = await runAntigravityMessengerTurn({
    binPath: process.execPath, argsPrefix: [fake], cwd, readDirs: [], sessionId: fresh.sessionId,
    prompt: 'again', systemPrompt: 'safe', scope: 'contact',
  });
  assert.equal(resumed.sessionId, fresh.sessionId);

  const { runAntigravityStructured } = await import('../lib/ai-trader-inference/adapters/antigravity');
  const structured = await runAntigravityStructured({
    binPath: process.execPath,
    argsPrefix: [fake],
    model: 'Gemini Fixture',
    reasoning: 'medium',
    prompt: '{"messages":[{"role":"user","content":"hello"}],"tools":[]}',
    systemPrompt: 'Use no tools and return only structured output.',
    schema: { type: 'object', additionalProperties: false, required: ['text', 'toolCalls'], properties: {
      text: { type: ['string', 'null'] }, toolCalls: { type: 'array', items: { type: 'object' } },
    } },
    signal: new AbortController().signal,
  });
  assert.deepEqual(structured, { text: 'PROVIDER_OK', toolCalls: [] });
  const isolatedArgs = JSON.parse(fs.readFileSync(argsFile, 'utf8')) as string[];
  for (const flag of ['--app-data-dir', '--gemini-dir']) assert(isolatedArgs.includes(flag), `missing ${flag}`);
  assert.equal(isolatedArgs[isolatedArgs.indexOf('--app-data-dir') + 1], 'app-data');
  const isolatedGeminiDir = isolatedArgs[isolatedArgs.indexOf('--gemini-dir') + 1];
  assert(path.isAbsolute(isolatedGeminiDir) && isolatedGeminiDir.startsWith(`${os.tmpdir()}${path.sep}`));
  assert.equal(isolatedGeminiDir.startsWith(`${os.homedir()}${path.sep}.gemini`), false);
  assert.equal(fs.existsSync(path.dirname(isolatedGeminiDir)), false, 'ephemeral Antigravity state root was not removed');
  const requests = JSON.parse(fs.readFileSync(requestsFile, 'utf8')) as Array<{ method: string; params?: any }>;
  assert.deepEqual(requests.find((request) => request.method === 'session/new')?.params?.mcpServers, []);
  assert.equal(requests.find((request) => request.method === 'session/set_model')?.params?.modelId, 'Gemini Fixture');

  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const runner = fs.readFileSync(path.join(repo, 'lib/antigravity-messenger-acp.ts'), 'utf8');
  assert.match(runner, /withRuntimeMemory\(input\.prompt, input\.systemPrompt\)/);
  const adapter = fs.readFileSync(path.join(repo, 'lib/messengers/provider-adapters/antigravity.ts'), 'utf8');
  assert.match(adapter, /process\.platform === 'win32'/);
  assert.match(adapter, /runAntigravityMessengerTurn/);
  console.log('Antigravity ACP verified: WhatsApp new/resume plus installed-app ephemeral state, no MCPs, model selection and strict structured output.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

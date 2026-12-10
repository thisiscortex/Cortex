import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-grok-adapter-'));
const grokHome = path.join(root, 'grok-home');
const cwd = path.join(root, 'contact');
const knowledge = path.join(root, 'knowledge');
const argsFile = path.join(root, 'args.jsonl');
const fake = path.join(root, 'fake-grok.mjs');
fs.mkdirSync(cwd, { recursive: true });
fs.mkdirSync(knowledge, { recursive: true });
process.env.GROK_HOME = grokHome;
process.env.GROK_FAKE_ARGS_FILE = argsFile;

fs.writeFileSync(fake, `
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args[0] === 'models') { console.log('Available models:\\ngrok-code-fast-1'); process.exit(0); }
fs.appendFileSync(process.env.GROK_FAKE_ARGS_FILE, JSON.stringify(args) + '\\n');
const value = (flag) => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : ''; };
const sessionId = value('--session-id') || value('--resume') || 'missing-session';
const dir = path.join(process.env.GROK_HOME, 'sessions', encodeURIComponent(process.cwd()), sessionId);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
  info: { id: sessionId, cwd: process.cwd() }, sandbox_profile: process.env.GROK_FAKE_SANDBOX || 'strict',
  updated_at: new Date().toISOString(), current_model_id: 'grok-code-fast-1',
}));
fs.writeFileSync(path.join(dir, 'chat_history.jsonl'), '');
console.log(JSON.stringify({ type: 'text', data: 'safe reply' }));
console.log(JSON.stringify({ type: 'end', sessionId }));
`);

try {
  const { runGrokTurn } = await import('../lib/grok-cli-runner');
  const options = { binPath: process.execPath, binArgsPrefix: [fake] };
  const fresh = await runGrokTurn({
    prompt: 'hello', systemPrompt: 'reply safely', cwd, permissionMode: 'default',
    messengerPolicy: { scope: 'contact', readDirs: [knowledge] },
  }, options);
  assert.equal(fresh.reply, 'safe reply');
  const rows = () => fs.readFileSync(argsFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[]);
  const contactArgs = rows()[0]!;
  const hasPair = (args: string[], flag: string, value: string) => args.some((item, index) => item === flag && args[index + 1] === value);
  assert(hasPair(contactArgs, '--sandbox', 'strict'));
  assert(hasPair(contactArgs, '--permission-mode', 'dontAsk'));
  assert(hasPair(contactArgs, '--tools', 'read_file,grep,list_dir'));
  assert(hasPair(contactArgs, '--add-dir', knowledge));
  for (const flag of ['--always-approve', '--verbatim', '--no-memory', '--no-subagents', '--disable-web-search']) {
    assert(contactArgs.includes(flag), `missing ${flag}`);
  }
  assert.match(contactArgs[contactArgs.indexOf('--disallowed-tools') + 1] || '', /run_terminal_cmd/);
  assert.match(contactArgs[contactArgs.indexOf('--disallowed-tools') + 1] || '', /CallMcpTool/);
  assert(hasPair(contactArgs, '--allow', 'Read(*)'));

  const resumed = await runGrokTurn({
    sessionId: fresh.sessionId, prompt: 'again', systemPrompt: 'reply safely', cwd,
    permissionMode: 'default', messengerPolicy: { scope: 'contact', readDirs: [] },
  }, options);
  assert.equal(resumed.sessionId, fresh.sessionId);
  assert(hasPair(rows()[1]!, '--resume', fresh.sessionId));

  const companyCwd = path.join(root, 'company');
  fs.mkdirSync(companyCwd);
  await runGrokTurn({
    prompt: 'record receipt', systemPrompt: 'accountant', cwd: companyCwd,
    permissionMode: 'default', messengerPolicy: { scope: 'company', readDirs: [] },
  }, options);
  assert(hasPair(rows()[2]!, '--tools', 'read_file,grep,list_dir,write,search_replace'));
  assert(rows()[2]!.some((item, index, args) => item === '--allow' && args[index + 1] === 'Edit(*)'));

  process.env.GROK_FAKE_SANDBOX = 'off';
  await assert.rejects(
    runGrokTurn({
      prompt: 'unsafe', cwd: path.join(root, 'bad'), permissionMode: 'default',
      messengerPolicy: { scope: 'contact', readDirs: [] },
    }, options),
    (error: any) => error?.code === 'messenger_isolation_unavailable',
  );

  const source = fs.readFileSync(path.join(process.cwd(), 'lib/messengers/provider-adapters/grok.ts'), 'utf8');
  assert.match(source, /messengerPolicy: \{ scope: input\.scope, readDirs: input\.readDirs \}/);
  assert.match(source, /process\.platform === 'win32'/);
  console.log('WhatsApp Grok adapter verified: strict sandbox receipt, safe tools, new/resume and fail-closed policy.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

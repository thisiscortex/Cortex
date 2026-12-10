import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'subscriber-resume-test-'));
const cwd = path.join(root, 'work');
const sid = 'codex-session-1234';
const localId = 'local-session-1234';
const claudeId = 'claude-session-1234';
const calls = [];
let responseMode = 'done';
let spawns = 0;
const settingsFile = path.join(root, 'settings.json');
function settings(codex = true) {
  fs.writeFileSync(settingsFile, JSON.stringify({ resumeSubscriberProviders: { claude: true, codex, local: true } }));
}
function transcript(dir, id) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id === claudeId ? `${id}.jsonl` : `rollout-test-${id}.jsonl`), JSON.stringify({ type: 'session_meta', cwd, payload: { id, cwd } }) + '\n');
}
fs.mkdirSync(cwd);
transcript(path.join(root, '.codex', 'sessions'), sid);
transcript(path.join(root, '.local-llm', 'codex-home', 'sessions'), localId);
const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
transcript(path.join(root, '.claude', 'projects', slug), claudeId);
settings();
const context = {
  __dirname: path.join(root, 'subscriber'),
  Buffer, URL, AbortController, setTimeout, clearTimeout,
  console: { log() {}, error() {} },
  module: { exports: {} },
  process: {
    env: { HOME: root, CORTEX_DATA_DIR: root, CORTEX_APP_URL: 'http://127.0.0.1:32000', CLAUDE_BIN: '/test/claude', RESUME_USER_EMAIL: 'test@example.invalid' },
    pid: process.pid,
    on() {}, kill() { throw new Error('unexpected kill'); }, exit() { throw new Error('unexpected exit'); },
  },
  require(name) {
    if (name === 'socket.io-client') return { io: () => ({ on() {} }) };
    if (name === 'fs') return fs;
    if (name === 'path') return path;
    if (name === 'child_process') return {
      execSync() { throw new Error('unexpected exec'); },
      spawn(bin, args, options) {
        spawns++;
        assert.equal(bin, '/test/claude', 'only Claude retains the CLI path');
        assert.equal(args[0], '--resume');
        assert.equal(options.env.DISABLE_AUTOUPDATER, '1');
        const child = new EventEmitter();
        child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
        queueMicrotask(() => { child.stdout.emit('data', '{"session_id":"claude-session-1234"}'); child.emit('close', 0); });
        return child;
      },
    };
    throw new Error(`unexpected require ${name}`);
  },
  async fetch(url, options) {
    calls.push({ url, body: JSON.parse(options.body), headers: options.headers });
    if (responseMode === 'http-error') return new Response('{"error":"Session is busy"}', { status: 409 });
    if (responseMode === 'stream-error') return new Response('{"type":"error","error":"resume refused"}\n');
    if (responseMode === 'truncated') return new Response('{"type":"text","text":"partial"}\n');
    return new Response(JSON.stringify({ type: 'done', reply: 'pong', sessionId: sid, slug }) + '\n');
  },
};
try {
  const source = fs.readFileSync(new URL('../subscriber/index.js', import.meta.url), 'utf8');
  vm.runInNewContext(source + '\nmodule.exports = { resumeSession };', context);
  const { resumeSession } = context.module.exports;
  const events = id => fs.readFileSync(path.join(root, 'subscriber.log'), 'utf8').trim().split('\n').map(JSON.parse).filter(e => e.event_id === id);
  const run = (id, provider = 'codex', session_id = sid) => resumeSession({ session_id, provider, event_id: id, message: 'Reply pong only.' });

  await run('success');
  assert.equal(calls[0].url, `http://127.0.0.1:32000/api/session/${slug}/${sid}?provider=codex`);
  assert.deepEqual(calls[0].body, { message: 'Reply pong only.', provider: 'codex', permissionMode: 'default' });
  assert.equal(calls[0].headers['x-cortex-notification-owner'], 'remote-resume');
  assert.equal(events('success').at(-1).event, 'resume_done');
  assert.equal(spawns, 0, 'Codex never starts a second CLI writer');

  for (const mode of ['http-error', 'stream-error', 'truncated']) {
    responseMode = mode;
    await run(mode);
    assert.equal(events(mode).at(-1).event, 'resume_failed');
    assert.equal(events(mode).at(-1).reason, 'codex_http_error');
    assert.ok(!events(mode).some(e => e.event === 'resume_done'), 'errors and incomplete streams must not report success');
  }
  settings(false);
  const before = calls.length;
  await run('disabled');
  assert.equal(calls.length, before);
  assert.equal(events('disabled').at(-1).reason, 'provider_disabled');

  settings(); responseMode = 'done';
  await run('local', 'local', localId);
  assert.equal(calls.at(-1).body.provider, 'local');
  assert.ok(!('permissionMode' in calls.at(-1).body), 'Local keeps its existing permission policy');
  await run('claude', 'claude', claudeId);
  assert.equal(spawns, 1);
  assert.equal(events('claude').at(-1).event, 'resume_done');
  console.log('subscriber Cortex Reflex: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

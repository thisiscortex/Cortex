import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const ts = require('typescript');
const nextServer = require('next/server');

const browserMode = process.argv[2];
assert(browserMode === 'internal' || browserMode === 'external');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-login-route-'));
const inputs = [];
let selections = 0;
let proc;

// Transpile the real route, replacing only its external process/state boundaries.
const compiledRoute = path.join(scratch, 'route.cjs');
const source = fs.readFileSync(new URL('../app/api/claude-cli/login/route.ts', import.meta.url), 'utf8');
fs.writeFileSync(compiledRoute, ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText);
const compiledRouteReal = fs.realpathSync(compiledRoute);
const boundaries = {
  'next/server': nextServer,
  '@/lib/claude-cli-login-browser': { resolveClaudeCliLoginBrowserMode: async () => { selections += 1; return browserMode; } },
  '@/lib/engines/claude-held-sessions': { releaseAllHeldClaudeSessions: async () => {} },
  '@/lib/paths': { findClaudeBin: () => 'fixture-claude', STATE_DIR: scratch, CLAUDE_NO_AUTO_UPDATE_ENV: {} },
  '@/lib/local-concierge/mcp': { scrubLocalConciergeProviderEnvironment: env => env },
  child_process: { spawn: (binary, args, options) => {
  assert.equal(binary, 'fixture-claude');
  assert.deepEqual(args, ['auth', 'login']);
  assert.equal(options.env.BROWSER, process.platform === 'win32' ? 'cmd /c exit 0' : '/usr/bin/true');
  proc = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 123,
    stdin: { write: input => inputs.push(input) }, kill: () => {},
  });
  return proc;
  } },
};
const originalLoad = Module._load;
Module._load = function(request, parent, ...args) {
  if (parent?.filename && fs.realpathSync(parent.filename) === compiledRouteReal) return boundaries[request] || require(request);
  return originalLoad.call(this, request, parent, ...args);
};

try {
  const { GET, POST } = require(compiledRoute);
  Module._load = originalLoad;
  const post = body => POST(new Request('http://fixture/api/claude-cli/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  assert.equal((await GET(new Request('http://fixture/api/claude-cli/login'))).status, 400);
  assert.equal((await post({ action: 'input', id: 'missing', input: 'fixture' })).status, 404);
  const started = await post({ action: 'start' });
  assert.equal(started.status, 200);
  const initial = await started.json();
  assert.equal(initial.browserMode, browserMode);
  assert.equal(initial.status, 'running');
  const id = initial.id;
  proc.stdout.emit('data', 'https://claude.ai/oauth/authorize?fixture=1\n');
  const read = await GET(new Request(`http://fixture/api/claude-cli/login?id=${id}`));
  const snapshot = await read.json();
  assert.equal(snapshot.browserMode, browserMode, 'polls retain the session browser choice');
  assert.equal(snapshot.loginUrl, 'https://claude.ai/oauth/authorize?fixture=1');
  assert.equal((await post({ action: 'input', id, input: ' ' })).status, 400);
  const submitted = await post({ action: 'input', id, input: 'fixture-code#fixture-state' });
  assert.equal(submitted.status, 200);
  assert.equal((await submitted.json()).browserMode, browserMode);
  assert.deepEqual(inputs, ['fixture-code#fixture-state\n']);
  assert.equal((await post({ action: 'unknown', id })).status, 400);
  proc.emit('close', 0);
  const done = await (await GET(new Request(`http://fixture/api/claude-cli/login?id=${id}`))).json();
  assert.equal(done.status, 'done');
  assert.equal(done.browserMode, browserMode);
  assert.equal((await post({ action: 'input', id, input: 'fixture' })).status, 409);
  const stopped = await (await post({ action: 'start' })).json();
  const cancelled = await (await post({ action: 'stop', id: stopped.id })).json();
  assert.equal(cancelled.status, 'error');
  assert.equal(cancelled.browserMode, browserMode);
  const target = 'https://claude.ai/oauth/authorize?opaque-fixture_123';
  for (const terminator of ['\x07', '\x1b\\']) {
    const login = await post({ action: 'start' });
    const { id } = await login.json();
    const poll = async () => (await GET(new Request('http://fixture/api/claude-cli/login?id=' + id))).json();
    // Claude Code wraps the repeated URL in an OSC 8 hyperlink.
    proc.stderr.emit('data', '\x1b]8;;' + target.slice(0, -3));
    assert.equal((await poll()).loginUrl, null, 'never open a partial URL');
    proc.stderr.emit('data', target.slice(-3) + terminator + target + '\x1b]8;;' + terminator + '\n');
    const result = await poll();
    assert.equal(result.loginUrl, target);
    assert.equal(result.output.trim(), target);
    await post({ action: 'stop', id });
  }
  assert.equal(selections, 1, 'host selection is cached per server');
  assert(!fs.readFileSync(path.join(scratch, 'claude-cli-login.log'), 'utf8').includes('fixture-code'), 'login diagnostics omit authorization codes');
  console.log(`Claude login route (${browserMode}): snapshot mode, URL, input, completion, cancellation and error contracts passed.`);
} finally {
  Module._load = originalLoad;
  fs.rmSync(scratch, { recursive: true, force: true });
}

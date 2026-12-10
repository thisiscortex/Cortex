import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createDesktopPermissionRegistry, desktopPermissionRegistry } from '../lib/external-session/desktop-permission-registry';
import { handleDesktopHook } from '../lib/external-session/desktop-permission-hook';
import { PROJECTS_DIR } from '../lib/paths';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';

const TOKEN = 'b'.repeat(64);
process.env.ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN = TOKEN;
const { POST } = await import('../app/api/external-session/claude-desktop/permission/route');
const installer = (await import('../electron/claude-desktop-hook-installer.js')).default as typeof import('../electron/claude-desktop-hook-installer.js');

const sid = '471d9475-9680-470a-b2ac-beaf057cb45a';
const transcript = path.join(PROJECTS_DIR, '-fixture-project', `${sid}.jsonl`);
const rule = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'localSettings' };
const request = (over: Record<string, unknown> = {}) => ({ session_id: sid, transcript_path: transcript, cwd: '/p',
  hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' }, permission_suggestions: [rule], ...over });

// --- handleDesktopHook boundaries -------------------------------------------------------
{
  const registry = createDesktopPermissionRegistry();
  const run = (payload: unknown, extra: Parameters<typeof handleDesktopHook>[1] = {}) => handleDesktopHook(payload, { registry, isOwned: () => false, ...extra });
  for (const bad of [null, 'x', [], {}, request({ session_id: 'not-a-uuid' }), request({ tool_name: '' }),
    request({ transcript_path: '/etc/passwd' }), request({ transcript_path: path.join(PROJECTS_DIR, 'p', 'other.jsonl') }),
    request({ transcript_path: `${PROJECTS_DIR}/../x/${sid}.jsonl` }), request({ hook_event_name: 'PreToolUse' })]) {
    assert.deepEqual(await run(bad), { status: 204 });
  }
  assert.equal(registry.size(), 0, 'rejected payloads never register');
  for (const tool of ['AskUserQuestion', 'ExitPlanMode', 'mcp__cortex_context__ask_user_question']) {
    assert.deepEqual(await run(request({ tool_name: tool })), { status: 204 });
  }
  assert.deepEqual(await run(request(), { isOwned: () => true }), { status: 204 }, 'Cortex-owned turns keep their own approval flow');
  assert.equal(registry.size(), 0);

  const decide = async (decision: 'allow' | 'deny' | 'allow_always', payload = request()) => {
    const pending = run(payload);
    await new Promise(resolve => setImmediate(resolve));
    const view = registry.pendingFor(sid)!;
    assert(view); assert.equal(view.kind, payload.tool_name === 'Bash' ? 'command' : 'tool');
    assert.equal(registry.decide('other-session', view.id, decision), 'stale', 'ids are bound to their session');
    assert.equal(registry.decide(sid, view.id, decision), 'delivered');
    assert.equal(registry.decide(sid, view.id, 'deny'), 'stale', 'single use');
    return pending;
  };
  assert.deepEqual(await decide('allow'), { status: 200, body: { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } } });
  assert.deepEqual(await decide('deny'), { status: 200, body: { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny' } } } });
  assert.deepEqual(await decide('allow_always'), { status: 200, body: { hookSpecificOutput: { hookEventName: 'PermissionRequest',
    decision: { behavior: 'allow', updatedPermissions: [rule] } } } });
  const noRule = request({ permission_suggestions: [{ type: 'addDirectories', directories: ['/p'], destination: 'session' },
    { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'deny', destination: 'localSettings' }, { type: 'setMode', mode: 'bypassPermissions' }] });
  const pendingNoRule = run(noRule); await new Promise(resolve => setImmediate(resolve));
  const noRuleView = registry.pendingFor(sid)!;
  assert.deepEqual(noRuleView.decisions, ['allow', 'deny'], 'Always allow is offered only with a CLI-suggested allow rule');
  assert.equal(registry.decide(sid, noRuleView.id, 'allow_always'), 'unavailable');
  assert.equal(registry.decide(sid, noRuleView.id, 'allow'), 'delivered'); await pendingNoRule;

  // Desktop answered: PostToolUse / PostToolUseFailure release the hook with no decision.
  for (const event of ['PostToolUse', 'PostToolUseFailure']) {
    const pending = run(request()); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(await run(request({ hook_event_name: event })), { status: 204 });
    assert.deepEqual(await pending, { status: 204 });
    assert.equal(registry.pendingFor(sid), null);
  }
  // A Post event for a different command does not release an unrelated request when two are pending.
  const a = run(request({ tool_input: { command: 'one' } })); const b = run(request({ tool_input: { command: 'two' } }));
  await new Promise(resolve => setImmediate(resolve));
  await run(request({ hook_event_name: 'PostToolUse', tool_input: { command: 'two' } }));
  assert.deepEqual(await b, { status: 204 });
  assert.equal(registry.pendingFor(sid)?.command, 'one');
  registry.decide(sid, registry.pendingFor(sid)!.id, 'allow'); await a;
  // The CLI dropping the hook (timeout/cancel) abandons the request.
  const controller = new AbortController();
  const aborted = run(request(), { signal: controller.signal }); await new Promise(resolve => setImmediate(resolve));
  assert(registry.pendingFor(sid)); controller.abort();
  assert.deepEqual(await aborted, { status: 204 }); assert.equal(registry.pendingFor(sid), null);
  // Per-session cap.
  const waits = Array.from({ length: 8 }, (_, i) => run(request({ tool_input: { command: `c${i}` } })));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await run(request({ tool_input: { command: 'overflow' } })), { status: 204 });
  while (registry.pendingFor(sid)) registry.decide(sid, registry.pendingFor(sid)!.id, 'deny');
  await Promise.all(waits);
}

// --- Route and hook script end to end ------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer);
  const abort = new AbortController(); res.on('close', () => { if (!res.writableEnded) abort.abort(); });
  const response = await POST(new Request(`http://127.0.0.1:${(server.address() as { port: number }).port}${req.url}`, {
    method: 'POST', headers: req.headers as Record<string, string>, body: Buffer.concat(chunks), signal: abort.signal }));
  res.writeHead(response.status, { 'content-type': response.headers.get('content-type') ?? 'text/plain' });
  res.end(Buffer.from(await response.arrayBuffer()));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const endpoint = `${origin}/api/external-session/claude-desktop/permission`;
const post = (body: string, headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` }) =>
  fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
assert.equal((await post('{}', {})).status, 403, 'no token');
assert.equal((await post('{}', { Authorization: `Bearer ${'c'.repeat(64)}` })).status, 403, 'wrong token');
assert.equal((await post('{}', { Authorization: `Bearer ${TOKEN}`, Origin: 'https://example.org' })).status, 403, 'browser origin');
assert.equal((await post('x'.repeat(70000))).status, 413);
assert.equal((await post('{')).status, 400);
assert.equal((await post('{}')).status, 204);

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-desktop-hook-'));
try {
  const options = { home, env: { ...process.env, CORTEX_DATA_DIR: path.join(home, 'data') } };
  const p = installer.paths(options);
  fs.mkdirSync(path.dirname(p.settings), { recursive: true });
  const existing = { model: 'opus', permissions: { allow: ['Bash(ls *)'] }, hooks: {
    PermissionRequest: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/other/hook.sh' }] }],
    Stop: [{ hooks: [{ type: 'command', command: '/other/stop.sh' }] }] } };
  fs.writeFileSync(p.settings, JSON.stringify(existing));
  assert.equal(installer.hookStatus(options).installed, false);
  assert.equal(installer.installHook(options).changed, true);
  const installed = JSON.parse(fs.readFileSync(p.settings, 'utf8'));
  assert.equal(installed.model, 'opus'); assert.deepEqual(installed.permissions, existing.permissions);
  assert.deepEqual(installed.hooks.Stop, existing.hooks.Stop);
  assert.equal(installed.hooks.PermissionRequest.length, 2); assert.equal(installed.hooks.PermissionRequest[0].hooks[0].command, '/other/hook.sh');
  for (const event of ['PermissionRequest', 'PostToolUse', 'PostToolUseFailure']) {
    assert(installed.hooks[event].some((entry: { hooks: { command: string }[] }) => entry.hooks[0].command === p.script));
  }
  assert.equal(JSON.parse(fs.readFileSync(`${p.settings}.cortex-backup`, 'utf8')).hooks.Stop.length, 1, 'first install keeps a backup of the original');
  assert.equal(fs.statSync(p.script).mode & 0o777, 0o700);
  assert.equal(spawnSync('sh', ['-n', p.script]).status, 0);
  assert.equal(installer.installHook(options).changed, false, 'idempotent');
  assert.equal(installer.hookStatus(options).installed, true);

  // The installed script: silent unless it is a Desktop session and Cortex is reachable and answers.
  const runScript = (stdin: string, env: Record<string, string>) => new Promise<{ code: number | null; out: string }>(resolve => {
    const child = spawn('sh', [p.script], { env: { ...process.env, PATH: process.env.PATH!, HOME: home, ...env } as NodeJS.ProcessEnv });
    let out = ''; child.stdout.on('data', chunk => { out += chunk; });
    child.on('close', code => resolve({ code, out })); child.stdin.end(stdin);
  });
  const desktopEnv = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
  const payload = JSON.stringify(request());
  assert.deepEqual(await runScript(payload, {}), { code: 0, out: '' }, 'terminal sessions are untouched');
  assert.deepEqual(await runScript(payload, { CLAUDE_CODE_ENTRYPOINT: 'cli' }), { code: 0, out: '' });
  assert.deepEqual(await runScript(payload, desktopEnv), { code: 0, out: '' }, 'no runtime file: Cortex not running');
  const writeRuntime = (url: string, token: string) => { fs.mkdirSync(path.dirname(p.runtime), { recursive: true }); fs.writeFileSync(p.runtime, `URL=${url}\nTOKEN=${token}\n`); };
  writeRuntime('http://127.0.0.1:9', TOKEN);
  assert.deepEqual(await runScript(payload, desktopEnv), { code: 0, out: '' }, 'unreachable Cortex');
  writeRuntime('http://example.org:80', TOKEN);
  assert.deepEqual(await runScript(payload, desktopEnv), { code: 0, out: '' }, 'non-loopback URL is never contacted');
  writeRuntime(origin, 'c'.repeat(64));
  assert.deepEqual(await runScript(payload, desktopEnv), { code: 0, out: '' }, 'stale token');
  writeRuntime(origin, TOKEN);
  const registry = desktopPermissionRegistry();
  const answer = async (decision: 'allow' | 'deny' | 'allow_always') => {
    const result = runScript(payload, desktopEnv);
    for (let i = 0; i < 100 && !registry.pendingFor(sid); i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(registry.decide(sid, registry.pendingFor(sid)!.id, decision), 'delivered');
    return result;
  };
  for (const decision of ['allow', 'deny', 'allow_always'] as const) {
    const { code, out } = await answer(decision);
    assert.equal(code, 0);
    const parsed = JSON.parse(out).hookSpecificOutput;
    assert.equal(parsed.hookEventName, 'PermissionRequest');
    assert.equal(parsed.decision.behavior, decision === 'deny' ? 'deny' : 'allow');
    assert.equal(!!parsed.decision.updatedPermissions, decision === 'allow_always');
  }
  // Desktop answers first: the PostToolUse hook releases the waiting PermissionRequest hook.
  const waiting = runScript(payload, desktopEnv);
  for (let i = 0; i < 100 && !registry.pendingFor(sid); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(await runScript(JSON.stringify(request({ hook_event_name: 'PostToolUse' })), desktopEnv), { code: 0, out: '' });
  assert.deepEqual(await waiting, { code: 0, out: '' }); assert.equal(registry.pendingFor(sid), null);
  // A Cortex-owned turn is never intercepted.
  const turn = registerActiveTurn({ turnId: 'owned', provider: 'claude', slug: 'fixture', sessionId: sid }); turn.beginRun(new AbortController());
  assert.deepEqual(await runScript(payload, desktopEnv), { code: 0, out: '' }); unregisterActiveTurn('owned');

  // Uninstall removes only Cortex's entries and records the opt-out.
  assert.equal(installer.uninstallHook(options).changed, true);
  const removed = JSON.parse(fs.readFileSync(p.settings, 'utf8'));
  assert.deepEqual(removed.hooks, existing.hooks); assert.equal(fs.existsSync(p.script), false);
  assert.equal(installer.hookStatus(options).disabled, true);
  assert.deepEqual(installer.ensureHookInstalled(options), { installed: false, skipped: 'disabled' }, 'startup respects the opt-out');
  assert.equal(installer.installHook(options).installed, true); assert.equal(installer.hookStatus(options).disabled, false);
  // A user may append another hook to Cortex's matcher group after installation.
  const mixed = JSON.parse(fs.readFileSync(p.settings, 'utf8'));
  const ownedGroup = mixed.hooks.PermissionRequest.find((entry: { hooks: { command: string }[] }) => entry.hooks.some(hook => hook.command === p.script));
  ownedGroup.matcher = 'Bash';
  ownedGroup.hooks.push({ type: 'command', command: '/other/mixed-group-hook.sh' });
  fs.writeFileSync(p.settings, JSON.stringify(mixed));
  installer.uninstallHook(options);
  const mixedRemoved = JSON.parse(fs.readFileSync(p.settings, 'utf8'));
  assert(mixedRemoved.hooks.PermissionRequest.some((entry: { matcher?: string; hooks: { command: string }[] }) =>
    entry.matcher === 'Bash' && entry.hooks.length === 1 && entry.hooks[0].command === '/other/mixed-group-hook.sh'),
    'uninstall preserves other hooks and matcher metadata in a mixed group');
  assert.equal(installer.installHook(options).installed, true);
  // Invalid JSON is never overwritten.
  fs.writeFileSync(p.settings, '{ not json');
  assert.throws(() => installer.installHook(options)); assert.equal(fs.readFileSync(p.settings, 'utf8'), '{ not json');
  assert.equal(typeof (installer.ensureHookInstalled(options) as { error?: string }).error, 'string');
  fs.rmSync(p.settings); fs.rmSync(`${p.settings}.cortex-backup`);
  assert.equal(installer.installHook(options).changed, true, 'missing settings file is created');
  assert.equal(fs.statSync(p.settings).mode & 0o777, 0o600);
  assert.equal(installer.writeRuntimeFile({ url: origin, token: TOKEN }, options), p.runtime);
  assert.throws(() => installer.writeRuntimeFile({ url: 'http://example.org:80', token: TOKEN }, options));
  assert.throws(() => installer.writeRuntimeFile({ url: origin, token: 'short' }, options));
  installer.removeRuntimeFile(options); assert.equal(fs.existsSync(p.runtime), false);
} finally { server.close(); server.closeAllConnections(); fs.rmSync(home, { recursive: true, force: true }); }
console.log('Desktop hook: payload/transcript/token boundaries, allow/deny/always, Desktop-answered release, abort, caps, script isolation and installer safety passed.');

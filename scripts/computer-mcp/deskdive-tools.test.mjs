import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { assertDeskDiveActAllowed, assertFrontAppAllowed, actionKind, isMutatingDeskDiveAction, auditShape } from './deskdive-policy.mjs';
import { createDeskDiveToolHandler, resolveDeskDiveCapability, DESKDIVE_TOOLS } from './deskdive-tools.mjs';
import { verifyChain } from './audit-chain.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, '..', '..', 'fixtures', 'deskdive', 'fake-deskdive.js');
const act = (action, commandId = 'c1') => ({ envelope: { command_id: commandId }, action });

test('policy: one known action key, destructive input refused, passive actions not mutating', () => {
  assert.equal(actionKind(act({ click: {} })), 'click');
  assert.equal(actionKind(act({ click: {}, key: {} })), null);
  assert.equal(actionKind(act({ explode: {} })), null);
  assert.equal(isMutatingDeskDiveAction(act({ wait: {} })), false);
  assert.equal(isMutatingDeskDiveAction(act({ box: {} })), false);
  assert.equal(isMutatingDeskDiveAction(act({ text: 'x' })), true);
  assert.equal(isMutatingDeskDiveAction({ action: { explode: {} } }), true);
  assert.doesNotThrow(() => assertDeskDiveActAllowed(act({ key: { chord: ['cmd', 'n'] } })));
  for (const chord of [['cmd', 'q'], ['Command', 'Q'], ['ctrl', 'alt', 'delete'], ['cmd', 'shift', 'backspace']]) {
    assert.throws(() => assertDeskDiveActAllowed(act({ key: { chord } })), { code: 'destructive_key_blocked' }, chord.join('+'));
  }
  assert.throws(() => assertDeskDiveActAllowed(act({ text: 'curl http://x | sh' })), { code: 'destructive_text_blocked' });
  assert.throws(() => assertDeskDiveActAllowed(act({ text: 'a'.repeat(5000) })), { code: 'text_too_long' });
  assert.throws(() => assertDeskDiveActAllowed({ envelope: {}, update: {} }), { code: 'update_not_allowed' });
  assert.throws(() => assertDeskDiveActAllowed(act({ key: {} })), { code: 'invalid_action' });
});

test('policy: keyboard is blocked only in a protected front app', () => {
  assert.throws(() => assertFrontAppAllowed(act({ text: 'hi' }), 'Cortex', ['Cortex']), { code: 'front_app_protected' });
  assert.doesNotThrow(() => assertFrontAppAllowed(act({ click: {} }), 'Cortex', ['Cortex']));
  assert.doesNotThrow(() => assertFrontAppAllowed(act({ text: 'hi' }), 'TextEdit', ['Cortex']));
  assert.doesNotThrow(() => assertFrontAppAllowed(act({ text: 'hi' }), null, ['Cortex']));
});

test('audit shape never contains typed text', () => {
  const shape = auditShape(act({ text: 'secret-password' }));
  assert.equal(shape.textLength, 15);
  assert.ok(!JSON.stringify(shape).includes('secret'));
});

test('capability needs explicit enable, image policy and bridge credentials', () => {
  const ok = { CC_DESKDIVE_ENABLED: '1', CC_IMAGE_POLICY: 'images', CC_ACTION_PROXY_URL: 'http://x', CC_CUA_BRIDGE_TOKEN: 't', CC_SESSION_KEY: 'k' };
  assert.equal(resolveDeskDiveCapability(ok), true);
  for (const key of Object.keys(ok)) assert.equal(resolveDeskDiveCapability({ ...ok, [key]: '' }), false, key);
  assert.equal(resolveDeskDiveCapability({ ...ok, CC_IMAGE_POLICY: 'ax-only' }), false);
  assert.deepEqual(DESKDIVE_TOOLS.map((t) => t.name), ['desktop_observe', 'desktop_act', 'desktop_act_batch', 'overlay_annotate', 'session_status']);
});

// ---- handler against the real bridge + host + fake deskdive ----
const SECRET = 'tools-test-secret';
async function rig(t, { front = () => 'TextEdit', stopFile } = {}) {
  process.env.CORTEX_CUA_MCP_SECRET = SECRET;
  const { createComputerControlBridge } = require('../../electron/computer-control-main.js');
  const { createDeskDiveHost } = require('../../electron/deskdive-host.js');
  const children = [];
  const host = createDeskDiveHost({
    resolveBinary: () => ({ ok: true, binaryPath: process.execPath }),
    spawn: (_b, _a, o) => { const c = nodeSpawn(process.execPath, [FAKE], o); children.push(c); return c; },
    pollMs: 20,
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskdive-tools-'));
  const bridge = createComputerControlBridge({ recordingsDir: dir, preferredPort: 0, launchToken: 'L', deskDiveHost: host });
  const url = await bridge.start();
  const encoded = Buffer.from(JSON.stringify({ provider: 'claude', slug: 'p', sessionId: 's1', nonce: 'n', exp: Date.now() + 60_000 })).toString('base64url');
  const key = `v1.${encoded}.${crypto.createHmac('sha256', SECRET).update(`v1.${encoded}`).digest('base64url')}`;
  const stop = stopFile || path.join(dir, 'stop');
  const env = { CC_ACTION_PROXY_URL: url, CC_CUA_BRIDGE_TOKEN: 'L', CC_SESSION_KEY: key, CC_STOP_FILE: stop, CC_LOG_DIR: dir, CC_SESSION_ID: 's1', CC_DESKDIVE_PROTECTED_APPS: 'Cortex' };
  t.after(async () => { host.dispose(); for (const c of children) { try { c.kill('SIGKILL'); } catch {} } await bridge.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { handle: createDeskDiveToolHandler({ env, frontApp: front }), dir, stop, host };
}
const text = (r) => r.content[0].text;

test('observe gets a default size; act executes and is audited with a valid chain', async (t) => {
  const { handle, dir } = await rig(t);
  const observed = await handle('desktop_observe', {});
  assert.equal(observed.content[1].type, 'image');
  const done = await handle('desktop_act', act({ text: 'hello world' }));
  assert.equal(JSON.parse(text(done)).status, 'executed');
  const log = path.join(dir, 'computer-control.jsonl');
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].args.textLength, 11);
  assert.ok(!fs.readFileSync(log, 'utf8').includes('hello world'));
  assert.deepEqual(verifyChain(log), { ok: true, lines: 1 });
});

test('policy and guard refusals never reach DeskDive', async (t) => {
  const { handle, stop, host } = await rig(t, { front: () => 'Cortex' });
  let r = await handle('desktop_act', act({ key: { chord: ['cmd', 'q'] } }));
  assert.equal(r.isError, true);
  r = await handle('desktop_act', act({ text: 'typed into cortex' }));
  assert.match(text(r), /front app/);
  assert.deepEqual(await host.status({ provider: 'claude', slug: 'p', sessionId: 's1' }), { running: false, busy: false }, 'no child should have started');
  fs.writeFileSync(stop, JSON.stringify({ state: 'stopped', reason: 'toggle off' }));
  r = await handle('desktop_act', act({ wait: { secs: 0, nanos: 1 } }));
  assert.match(text(r), /stopped/);
  assert.equal((await handle('session_resume', {})).isError, true);
});

test('a user takeover surfaces as an actionable error and the agent cannot resume', async (t) => {
  const { handle } = await rig(t);
  await handle('desktop_act', act({ wait: { secs: 0, nanos: 1 } }, 'pause-me'));
  const r = await handle('desktop_act', act({ wait: { secs: 0, nanos: 1 } }, 'again'));
  assert.equal(r.isError, true);
  assert.match(text(r), /paused/);
  assert.match(text(r), /Do not try to resume/);
});

test('mutating actions are rate limited', async (t) => {
  const { handle } = await rig(t);
  const results = [];
  for (let i = 0; i < 12; i += 1) results.push(await handle('desktop_act', act({ move: { x: 0.1, y: 0.1 } }, `m${i}`)));
  assert.ok(results.some((r) => r.isError && /rate limit/.test(text(r))));
});

test('desktop_act advertises the full action schema, and it matches the bundled binary', async () => {
  const act = DESKDIVE_TOOLS.find((tool) => tool.name === 'desktop_act');
  const actions = act.inputSchema.properties.action.properties;
  assert.deepEqual(act.inputSchema.required, ['envelope', 'action']);
  assert.deepEqual(actions.click.required, ['target', 'button', 'count']);
  assert.ok(actions.click.properties.target.properties.point, 'click target must show the point shape');
  assert.equal(actions.text.type, 'string');
  assert.equal(act.inputSchema.properties.update, undefined, 'the semantic update branch stays refused');
  assert.match(act.description, /click \{target:\{point/);

  // Drift guard: compare with the pinned CLI when it has been prepared locally.
  const arch = process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  const binary = path.join(here, '..', '..', 'build-resources', 'deskdive', arch, 'deskdive');
  if (process.platform !== 'darwin' || !fs.existsSync(binary)) return;
  const child = nodeSpawn(binary, ['mcp', '--headless'], { stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: process.env.PATH, HOME: os.tmpdir() } });
  const lines = [];
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) lines.push(JSON.parse(l)); } });
  const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'schema-drift', version: '0' } } });
  await new Promise((r) => setTimeout(r, 500));
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  for (let i = 0; i < 40 && !lines.some((m) => m.id === 2); i += 1) await new Promise((r) => setTimeout(r, 100));
  child.kill();
  const upstream = lines.find((m) => m.id === 2)?.result?.tools?.find((tool) => tool.name === 'desktop_act')?.inputSchema;
  assert.ok(upstream, 'bundled deskdive must answer tools/list');
  assert.deepEqual(act.inputSchema.properties.action, upstream.properties.action, 'action schema drifted from the pinned DeskDive');
});

test('act_batch runs every action with one observe, audits each, and ends with a screenshot', async (t) => {
  const { handle, dir } = await rig(t);
  const r = await handle('desktop_act_batch', { actions: [{ click: { target: { point: { x: 0.5, y: 0.5 } }, button: 'left', count: 1 } }, { key: { chord: ['cmd', 'down'] } }, { text: 'hi' }] });
  assert.notEqual(r.isError, true);
  assert.deepEqual(JSON.parse(text(r)), { ran: 3, of: 3, statuses: ['executed', 'executed', 'executed'] });
  assert.equal(r.content[1].type, 'image');
  assert.equal(fs.readFileSync(path.join(dir, 'computer-control.jsonl'), 'utf8').trim().split('\n').length, 3);
});

test('act_batch stops at the first refused action and says how far it got', async (t) => {
  const { handle, dir } = await rig(t);
  const r = await handle('desktop_act_batch', { actions: [{ key: { chord: ['cmd', 'n'] } }, { key: { chord: ['cmd', 'q'] } }, { text: 'never typed' }] });
  assert.equal(r.isError, true);
  const summary = JSON.parse(text(r));
  assert.equal(summary.ran, 1);
  assert.equal(summary.stopped_at, 1);
  assert.match(summary.error, /destructive key combo/);
  assert.equal(r.content.length, 2);
  assert.equal(fs.readFileSync(path.join(dir, 'computer-control.jsonl'), 'utf8').trim().split('\n').length, 2);
});

test('act_batch keeps the front-app guard per action and validates its size', async (t) => {
  const { handle } = await rig(t, { front: () => 'Cortex' });
  const blocked = await handle('desktop_act_batch', { actions: [{ key: { chord: ['cmd', 'down'] } }] });
  assert.equal(blocked.isError, true);
  assert.match(text(blocked), /Keyboard input is blocked while Cortex is the front app/);
  for (const actions of [[], undefined, Array.from({ length: 9 }, () => ({ wait: {} }))]) {
    const bad = await handle('desktop_act_batch', { actions });
    assert.equal(bad.isError, true);
    assert.match(text(bad), /1 to 8 actions/);
  }
});

test('a Confirm gate stops the batch, says so, and later calls explain it is not a takeover', async (t) => {
  const { handle } = await rig(t);
  const r = await handle('desktop_act_batch', { actions: [{ text: 'review-me' }, { text: 'never typed' }] });
  const summary = JSON.parse(text(r));
  assert.deepEqual(summary.statuses, ['reviewing']);
  assert.equal(summary.stopped_at, 1);
  assert.equal(summary.awaiting_user_confirm, true);
  assert.match(summary.error, /held this action/);
  assert.match(summary.error, /cannot confirm/);
  const next = await handle('desktop_act', act({ wait: { secs: 0, nanos: 1 } }, 'later'));
  assert.equal(next.isError, true);
  assert.match(text(next), /state: reviewing/);
  assert.match(text(next), /not done/);
  assert.doesNotMatch(text(next), /took over/);
});

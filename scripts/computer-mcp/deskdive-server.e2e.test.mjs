// Real MCP stdio round trip: SDK client -> deskdive-server.mjs -> bridge -> host -> fake deskdive.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, '..', '..', 'fixtures', 'deskdive', 'fake-deskdive.js');
const SECRET = 'e2e-secret';

async function start(t, extraEnv = {}) {
  process.env.CORTEX_CUA_MCP_SECRET = SECRET;
  const { createComputerControlBridge } = require('../../electron/computer-control-main.js');
  const { createDeskDiveHost } = require('../../electron/deskdive-host.js');
  const kids = [];
  const host = createDeskDiveHost({
    resolveBinary: () => ({ ok: true, binaryPath: process.execPath }),
    spawn: (_b, _a, o) => { const c = nodeSpawn(process.execPath, [FAKE], o); kids.push(c); return c; },
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskdive-e2e-'));
  const bridge = createComputerControlBridge({ recordingsDir: dir, preferredPort: 0, launchToken: 'L', deskDiveHost: host });
  const url = await bridge.start();
  const encoded = Buffer.from(JSON.stringify({ provider: 'claude', slug: 'p', sessionId: 's1', nonce: 'n', exp: Date.now() + 60_000 })).toString('base64url');
  const key = `v1.${encoded}.${crypto.createHmac('sha256', SECRET).update(`v1.${encoded}`).digest('base64url')}`;
  const client = new Client({ name: 'e2e', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, 'deskdive-server.mjs')],
    env: { PATH: process.env.PATH, CC_ACTION_PROXY_URL: url, CC_CUA_BRIDGE_TOKEN: 'L', CC_SESSION_KEY: key, CC_STOP_FILE: path.join(dir, 'stop'), CC_LOG_DIR: dir, CC_DESKDIVE_PROTECTED_APPS: 'Cortex', CC_IMAGE_POLICY: 'images', CC_DESKDIVE_ENABLED: '1', ...extraEnv },
    stderr: 'ignore',
  }));
  t.after(async () => { await client.close(); host.dispose(); for (const c of kids) { try { c.kill('SIGKILL'); } catch {} } await bridge.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return client;
}

test('lists the tools and runs observe + act through the whole stack', async (t) => {
  const client = await start(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name), ['desktop_observe', 'desktop_act', 'desktop_act_batch', 'overlay_annotate', 'session_status']);
  const observed = await client.callTool({ name: 'desktop_observe', arguments: {} });
  assert.equal(observed.content[1].type, 'image');
  const acted = await client.callTool({ name: 'desktop_act', arguments: { envelope: { command_id: 'e1' }, action: { wait: { secs: 0, nanos: 1 } } } });
  assert.equal(JSON.parse(acted.content[0].text).status, 'executed');
  const batched = await client.callTool({ name: 'desktop_act_batch', arguments: { actions: [{ wait: { secs: 0, nanos: 1 } }, { wait: { secs: 0, nanos: 1 } }] } });
  assert.equal(batched.isError, false);
  assert.deepEqual(JSON.parse(batched.content[0].text), { ran: 2, of: 2, statuses: ['executed', 'executed'] });
  assert.equal(batched.content[1].type, 'image');
});

test('advertises nothing when DeskDive is not enabled for the session', async (t) => {
  const client = await start(t, { CC_DESKDIVE_ENABLED: '0' });
  assert.deepEqual((await client.listTools()).tools, []);
  const r = await client.callTool({ name: 'desktop_observe', arguments: {} });
  assert.equal(r.isError, true);
});

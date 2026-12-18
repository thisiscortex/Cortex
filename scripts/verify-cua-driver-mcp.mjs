#!/usr/bin/env node
/** Hermetic proof that Stage B exposes Cua only from authenticated install evidence. */
import crypto from 'node:crypto';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveCuaCapability } from './computer-mcp/cua-capability.mjs';
import { CUA_READ_ACTIONS, CUA_TOOL, isMutatingCuaAction } from './computer-mcp/cua-schema.mjs';
import { assertReadOnlyCuaAction } from './computer-mcp/cua-policy.mjs';
import { handleCuaTool } from './computer-mcp/cua-bridge.mjs';

function assert(condition, message) { if (!condition) throw new Error(message); }
function payload(receipt) { return JSON.stringify({ schemaVersion: receipt.schemaVersion, product: receipt.product, descriptorId: receipt.descriptorId, productVersion: receipt.productVersion, runtimeRevision: receipt.runtimeRevision, targetId: receipt.targetId, artifactSha256: receipt.artifactSha256, installRoot: receipt.installRoot, driverHost: receipt.driverHost, installedAt: receipt.installedAt }); }

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-mcp-'));
try {
  const descriptorFile = path.join(process.cwd(), 'addons', 'cua-driver', 'runtime-descriptor.json');
  const descriptor = JSON.parse(fs.readFileSync(descriptorFile, 'utf8'));
  const targetId = `${process.platform}-${process.arch === 'x64' ? 'x64' : process.arch}`;
  const target = descriptor.targets[targetId];
  assert(target?.status === 'active', `fixture host must have an active descriptor target (${targetId})`);
  const root = path.join(fixture, 'driver-state');
  const installRoot = path.join(root, 'installs', descriptor.descriptorId);
  for (const relative of target.expectedInstalledPaths) {
    const file = path.join(installRoot, ...relative.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'fixture');
  }
  const keyFile = path.join(fixture, 'receipt.key'); const key = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, key, { mode: 0o600 });
  const receipt = { schemaVersion: 1, product: 'cua-driver', descriptorId: descriptor.descriptorId, productVersion: descriptor.productVersion, runtimeRevision: descriptor.runtimeRevision, targetId, artifactSha256: target.artifact.sha256, installRoot, driverHost: target.driverHost, installedAt: '2026-08-12T00:00:00.000Z' };
  const authenticated = { ...receipt, authTag: crypto.createHmac('sha256', key).update(payload(receipt)).digest('hex') };
  fs.mkdirSync(path.join(root, 'receipts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'active.json'), JSON.stringify({ descriptorId: descriptor.descriptorId, targetId, installRoot }));
  fs.writeFileSync(path.join(root, 'receipts', `${descriptor.descriptorId}.json`), JSON.stringify(authenticated));
  const env = { CC_CUA_ENABLED: '1', CC_PROVIDER: 'codex', CC_SLUG: 'fixture', CC_SESSION_KEY: 'signed-session-key', CORTEX_CUA_DRIVER_ROOT: root, CORTEX_CUA_DRIVER_RECEIPT_KEY_FILE: keyFile, CORTEX_CUA_DRIVER_DESCRIPTOR_FILE: descriptorFile };
  assert(resolveCuaCapability(env), 'valid receipt and pin must expose computer_use');
  await verifyHudBatch(env, fixture);
  assert(resolveCuaCapability({ ...env, CC_PROVIDER: 'meta' }), 'Meta Muse subscription must be eligible for the same receipt-gated computer_use capability');
  fs.writeFileSync(path.join(root, 'active.json'), JSON.stringify({ descriptorId: 'wrong', targetId, installRoot }));
  assert(!resolveCuaCapability(env), 'wrong active pin must fail closed');
  assert(CUA_TOOL.name === 'computer_use', 'tool name must be stable');
  assert(CUA_READ_ACTIONS.join(',') === 'status,doctor,list_apps,list_windows,capture,wait', 'Stage B action allowlist drifted');
  assert(!isMutatingCuaAction('capture') && isMutatingCuaAction('click'), 'mutation classification drifted');
  assertReadOnlyCuaAction({ action: 'capture', mode: 'ax' });
  let rejected = false; try { assertReadOnlyCuaAction({ action: 'click' }); } catch { rejected = true; }
  assert(rejected, 'mutating action must be rejected');
  const response = await handleCuaTool({ action: 'capture', mode: 'ax' }, { imagePolicy: 'ax-only' });
  assert(response.isError === true && response.content[0].text.includes('cua_service_unavailable'), 'Stage B must not fall back to foreground capture');
  console.log('PASS verify-cua-driver-mcp');
} finally { fs.rmSync(fixture, { recursive: true, force: true }); }

// Run the real HUD MCP child against a local bridge. Record only action
// names and targets, and simulate Stop arriving during an in-flight step.
async function verifyHudBatch(env, fixture) {
  const stopFile = path.join(fixture, 'stop');
  const calls = [];
  let stopAt = 0;
  let failAt = 0;
  const bridge = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { action, pid, windowId } = JSON.parse(raw);
    calls.push({ action, pid, windowId });
    if (calls.length === stopAt) fs.writeFileSync(stopFile, '{}');
    if (calls.length === failAt) {
      res.writeHead(409).end(JSON.stringify({ code: 'focus_failed', error: 'Target lost focus.' }));
      return;
    }
    res.end(JSON.stringify({ result: { structuredContent: { elements: [] } } }));
  });
  await new Promise(resolve => bridge.listen(0, '127.0.0.1', resolve));
  const client = new Client({ name: 'batch-verifier', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [path.resolve('scripts/computer-mcp/cua-server.mjs')],
    env: {
      ...env, CC_CUA_MUTATION_ENABLED: '1', CC_IMAGE_POLICY: 'ax-only',
      CC_ACTION_PROXY_URL: 'http://127.0.0.1:' + bridge.address().port,
      CC_CUA_BRIDGE_TOKEN: 'test', CC_STOP_FILE: stopFile, CC_LOG_DIR: fixture,
      CORTEX_COMPUTER_CAPTIONS: '0',
    },
  });
  try {
    await client.connect(transport);
    const tool = (await client.listTools()).tools[0];
    assert(tool.inputSchema.properties.actions.maxItems === 10 && !CUA_TOOL.inputSchema.properties.actions,
      'only the mutating HUD should advertise batches');
    const tab = { action: 'key', keyCombo: 'Tab' };
    const type = { action: 'type', text: 'private sample' };
    const send = async (actions, observe = 'ax') => {
      calls.length = 0;
      const result = await client.callTool({ name: 'computer_use', arguments: {
        action: 'batch', pid: 42, windowId: 7, actions, observe,
      } });
      return JSON.parse(result.content[0].text);
    };
    for (const actions of [
      [], Array(11).fill(tab), [tab, { ...tab, pid: 9 }], [tab, { action: 'batch' }],
      [tab, { action: 'click', x: 1, y: 2 }], [tab, { ...tab, keyCombo: 'cmd+shift+q' }],
      [tab, { ...type, elementToken: 'untrusted' }], [tab, { ...type, element: 42 }],
      [{ ...type, text: 'sudo ' }, { ...type, text: 'rm -rf /tmp/example' }],
    ]) {
      assert((await send(actions)).dispatched === 0 && !calls.length, 'invalid tail must block all input');
    }
    assert((await send([tab], 'vision')).dispatched === 0 && !calls.length, 'AX-only policy applies before input');
    const ok = await send([type, tab]);
    assert(ok.verdict === 'verify_fresh_state' && ok.results.length === 2
      && calls.map(c => c.action).join() === 'type,key,capture'
      && calls.every(c => c.pid === 42 && c.windowId === 7), 'one ordered batch and one final observation');
    failAt = 2;
    const lost = await send([type, tab, tab]);
    assert(lost.failedStep === 2 && lost.skipped === 1 && calls.length === 2, 'stop on focus failure without replay');
    failAt = 0;
    stopAt = 1;
    const stopped = await send([type, tab, tab]);
    assert(stopped.code === 'cua_batch_stopped' && stopped.results[1].code === 'computer_control_stopped'
      && stopped.failedStep === 2 && calls.length === 1, 'Stop must prevent every later input and observation');
    fs.unlinkSync(stopFile);
    const final = await send([tab]);
    assert(final.observation_error === 'computer_control_stopped' && calls.length === 1,
      'Stop during the last step must suppress the final capture');
    const log = fs.readFileSync(path.join(fixture, 'computer-control.jsonl'), 'utf8');
    assert(!log.includes(type.text) && log.includes('textLength'), 'audit steps without recording typed text');
  } finally {
    await client.close();
    bridge.close();
  }
}

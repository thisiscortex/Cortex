#!/usr/bin/env node
/**
 * Offline self-test for the Postiz MCP bridge. Verifies the bridge process:
 *   - exits non-zero with a clear message when its env is missing;
 *   - starts and answers a stdio `tools/list` when pointed at a stub HTTP MCP.
 *
 * No real Postiz stack is required — a tiny in-process HTTP MCP stub stands in.
 * Run: node scripts/postiz-mcp/selftest.mjs
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, 'server.mjs');

function fail(msg) {
  process.stderr.write(`FAIL: ${msg}\n`);
  process.exit(1);
}

// 1. Missing env → non-zero exit.
await new Promise((resolve) => {
  const child = spawn(process.execPath, [SERVER], { env: { ...process.env, POSTIZ_MCP_URL: '', POSTIZ_API_KEY: '' } });
  child.on('close', (code) => {
    if (code === 0) fail('bridge should exit non-zero without env');
    resolve();
  });
});

// 2. A minimal Streamable-HTTP MCP stub that answers initialize + tools/list.
const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const auth = req.headers['authorization'] || '';
    if (auth !== 'Bearer test-key') { res.writeHead(401).end(); return; }
    let msg = {};
    try { msg = JSON.parse(body); } catch {}
    const reply = (result) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    };
    if (msg.method === 'initialize') {
      reply({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '0' } });
    } else if (msg.method === 'notifications/initialized') {
      res.writeHead(202).end();
    } else if (msg.method === 'tools/list') {
      reply({ tools: [{ name: 'list_integrations', description: 'stub', inputSchema: { type: 'object' } }] });
    } else {
      reply({});
    }
  });
});

await new Promise((r) => stub.listen(0, '127.0.0.1', r));
const { port } = stub.address();

// 3. Drive the bridge over stdio and expect the stub's tool back.
const child = spawn(process.execPath, [SERVER], {
  env: { ...process.env, POSTIZ_MCP_URL: `http://127.0.0.1:${port}/api/mcp`, POSTIZ_API_KEY: 'test-key' },
  stdio: ['pipe', 'pipe', 'inherit'],
});

const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n');
let buf = '';
const timer = setTimeout(() => fail('timed out waiting for tools/list response'), 10_000);

child.stdout.on('data', (chunk) => {
  buf += chunk.toString();
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id === 1) {
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    } else if (msg.id === 2) {
      const names = (msg.result?.tools ?? []).map((t) => t.name);
      clearTimeout(timer);
      child.kill();
      stub.close();
      if (!names.includes('list_integrations')) fail(`expected proxied tool, got ${JSON.stringify(names)}`);
      process.stdout.write('OK: postiz-mcp bridge proxied tools/list\n');
      process.exit(0);
    }
  }
});

send({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'selftest', version: '0' } },
});

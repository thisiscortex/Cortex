#!/usr/bin/env node
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const child = spawn(process.execPath, [path.join(HERE, 'server.mjs')], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, HYPERLIQUID_PRIVATE_KEY: '' },
});

let nextId = 1;
let buffer = '';
let stderr = '';
const waiters = new Map();
const timeout = setTimeout(() => finish(new Error('MCP selftest timed out')), 15000);

child.stdout.on('data', (chunk) => { buffer += chunk.toString(); drain(); });
child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
child.on('error', finish);

try {
  await call('initialize', {
    protocolVersion: '2025-06-18', capabilities: {},
    clientInfo: { name: 'dopamine-selftest', version: '0.1.0' },
  });
  notify('notifications/initialized', {});
  const listed = await call('tools/list', {});
  const names = (listed.tools || []).map((tool) => tool.name);
  for (const required of [
    'hyperliquid_markets', 'hyperliquid_account', 'hyperliquid_trade_preview', 'hyperliquid_monitor_status',
  ]) {
    if (!names.includes(required)) throw new Error(`Missing tool: ${required}`);
  }
  if (names.some((name) => /(place|execute|cancel|close)_?order/i.test(name))) {
    throw new Error('Write-capable tool unexpectedly exposed');
  }
  const status = await call('tools/call', { name: 'hyperliquid_monitor_status', arguments: {} });
  const payload = JSON.parse(status.content?.[0]?.text || '{}');
  if (payload.readOnly !== true) throw new Error('Monitor status is not marked read-only');
  console.log(`dopamine MCP selftest ok: ${names.length} read-only tools`);
  finish();
} catch (error) {
  finish(error);
}

function call(method, params) {
  const id = nextId++;
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  return new Promise((resolve, reject) => waiters.set(id, { resolve, reject }));
}

function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
}

function drain() {
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    const waiter = waiters.get(message.id);
    if (!waiter) continue;
    waiters.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message || JSON.stringify(message.error)));
    else waiter.resolve(message.result);
  }
}

function finish(error) {
  clearTimeout(timeout);
  try { child.stdin.end(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  if (error) {
    console.error(`dopamine MCP selftest failed: ${error.message}${stderr.trim() ? `\n${stderr.trim()}` : ''}`);
    process.exitCode = 1;
  }
}

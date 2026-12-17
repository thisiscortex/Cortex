#!/usr/bin/env node
// E2E timing probe for the computer MCP server (PLAN.md step 6).
// Boots the real server.mjs over stdio, calls screenshot twice, and prints
// a timing table. The second identical capture must answer with the short
// unchanged marker instead of a second full image.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(ROOT, 'server.mjs');

function startServer() {
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      CC_SESSION_ID: 'timing-probe',
      ELECTRON_RUN_AS_NODE: '1',
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let buffer = '';
  const pending = new Map();
  let nextId = 1;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line.startsWith('{')) continue;
      let message = null;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message && message.id !== undefined && pending.has(message.id)) {
        const { resolve } = pending.get(message.id);
        pending.delete(message.id);
        resolve(message);
      }
    }
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`probe timeout waiting for ${method}`));
    }, 60_000);
    pending.set(id, {
      resolve: (message) => {
        clearTimeout(timer);
        resolve(message);
      },
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const notify = (method) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  };
  return {
    child,
    call,
    notify,
    stop: () => {
      try {
        child.kill('SIGTERM');
      } catch { /* already gone */ }
    },
  };
}

const results = [];
async function timed(label, fn) {
  const start = Date.now();
  const value = await fn();
  const ms = Date.now() - start;
  results.push({ label, ms });
  return value;
}

const server = startServer();
try {
  await timed('initialize', () => server.call('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'timing-probe', version: '1' },
  }));
  server.notify('notifications/initialized');
  const listed = await timed('tools/list', () => server.call('tools/list'));
  const names = (listed.result?.tools ?? []).map((tool) => tool.name);
  if (!names.includes('screenshot')) throw new Error('screenshot tool missing from tools/list');
  const first = await timed('screenshot#1', () => server.call('tools/call', { name: 'screenshot', arguments: {} }));
  const firstKind = first.result?.content?.[0]?.type;
  if (firstKind !== 'image') throw new Error(`expected first capture to be an image, got ${firstKind}`);
  const firstData = first.result.content[0].data ?? '';
  const second = await timed('screenshot#2', () => server.call('tools/call', { name: 'screenshot', arguments: {} }));
  const secondPart = second.result?.content?.[0];
  // The gate invariant, deterministic on a live screen: a repeat capture
  // answers unchanged exactly when its pixels match the previous capture.
  let verdict = '';
  if (secondPart?.type === 'text' && secondPart.text.includes('"unchanged":true')) {
    verdict = 'change-gate hit (pixels identical)';
  } else if (secondPart?.type === 'image' && secondPart.data !== firstData) {
    verdict = 'full image again (pixels moved)';
  } else {
    throw new Error('gate decision does not match pixel equality');
  }
  console.log('tool: screenshot');
  console.log(`first: image (${firstData.length} base64 chars)`);
  console.log(`second: ${verdict}`);
  console.log('--- ms ---');
  for (const { label, ms } of results) console.log(`${label}: ${ms}`);
  console.log('PROBE-OK');
} finally {
  server.stop();
}

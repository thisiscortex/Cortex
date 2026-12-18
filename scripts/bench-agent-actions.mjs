#!/usr/bin/env node
// Benchmark for the agent-facing cost of browser-use and computer-use calls.
//
// What it measures (model-visible cost, the dominant latency lever):
//   - tool calls needed for a fixed scenario (each call is one model turn)
//   - bytes/estimated tokens the model receives per scenario
//   - screenshot bytes and capture time on the real machine
//
// Browser side runs the REAL scripts/cortex-mcp/server.mjs against a mock host
// that returns a snapshot shaped like electron/internal-browser-main.js
// snapshot(); it does NOT measure Electron/CDP time. Computer side runs the
// REAL scripts/computer-mcp/server.mjs (screenshot is a real capture).
//
// usage: node scripts/bench-agent-actions.mjs [--label before|after] [--out file.json]

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const label = arg('label', 'run');
const outFile = arg('out', '');
const RUNS = Number(arg('runs', 5));

const textBytes = (result) => (result?.content ?? []).reduce((sum, part) => {
  if (part.type === 'text') return sum + Buffer.byteLength(part.text, 'utf8');
  if (part.type === 'image') return sum + Buffer.byteLength(part.data ?? '', 'utf8');
  return sum;
}, 0);
const textChars = (result) => (result?.content ?? []).reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0);
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

// ---- browser ---------------------------------------------------------------
function mockSnapshot(url) {
  const recording = (n) => ({ id: `rec-${n}`, name: `Saved flow ${n}`, createdAt: '2026-12-01T10:00:00.000Z', actionCount: 12 + n, device: { width: 1280, height: 800 } });
  return {
    running: true,
    engine: 'electron-webview',
    version: 42,
    url,
    title: 'Example app - Sign in',
    viewport: { width: 1280, height: 800, deviceScaleFactor: 2 },
    contextItems: [],
    savedActionRecordings: [1, 2, 3, 4, 5, 6].map(recording),
    selected: [],
    recording: { active: false, actionCount: 0 },
    diagnostics: { networkEvents: 37, consoleEvents: 2 },
    passkeys: { state: 'unavailable', reason: 'api_unavailable' },
    activePageId: 'page-1',
    whopPurchaseRestore: { status: 'idle' },
    federatedPopupLifecycle: { state: 'idle' },
    pages: [1, 2, 3].map((n) => ({ id: `page-${n}`, url: `https://example.com/p/${n}`, title: `Page ${n}`, active: n === 1, epoch: 3 })),
    popups: [],
  };
}

async function startMockHost() {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      let parsed = {};
      try { parsed = body ? JSON.parse(body) : {}; } catch { /* ignore */ }
      hits.push({ method: req.method, action: parsed.action });
      const url = parsed.action === 'wait-for'
        ? 'https://example.com/dashboard'
        : 'https://example.com/login';
      const payload = parsed.action === 'wait-for'
        ? { matched: true, waitedMs: 120, url, title: 'Dashboard' }
        : mockSnapshot(url);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, hits, origin: `http://127.0.0.1:${server.address().port}` };
}

async function benchBrowser() {
  const host = await startMockHost();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'scripts/cortex-mcp/server.mjs')],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      CORTEX_CAPABILITY_ORIGIN: host.origin,
      CORTEX_BROWSER_CAPABILITY: 'bench-capability',
      CORTEX_BROWSER_AGENT_ACTIONS: JSON.stringify(['start', 'navigate', 'page-text', 'query-elements', 'click', 'type', 'press', 'scroll', 'hover', 'wait-for']),
    },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'bench', version: '1' });
  await client.connect(transport);
  try {
    const tools = (await client.listTools()).tools;
    const act = tools.find((tool) => tool.name === 'browser_act');
    if (!act) throw new Error('browser_act not exposed');
    const supportsBatch = Boolean(act.inputSchema?.properties?.actions);
    const steps = [
      { action: 'type', selector: '#email', text: 'user@example.com' },
      { action: 'type', selector: '#password', text: 'hunter2hunter2' },
      { action: 'press', key: 'Enter' },
      { action: 'wait_for', urlContains: '/dashboard', timeoutMs: 5000 },
    ];
    const runOnce = async () => {
      const started = performance.now();
      let calls = 0;
      let bytes = 0;
      let chars = 0;
      if (supportsBatch) {
        const result = await client.callTool({ name: 'browser_act', arguments: { action: 'batch', actions: steps } });
        if (result.isError) throw new Error(`batch failed: ${JSON.stringify(result.content)}`);
        calls = 1; bytes = textBytes(result); chars = textChars(result);
      } else {
        for (const step of steps) {
          const result = await client.callTool({ name: 'browser_act', arguments: step });
          if (result.isError) throw new Error(`step failed: ${JSON.stringify(result.content)}`);
          calls += 1; bytes += textBytes(result); chars += textChars(result);
        }
      }
      return { calls, bytes, chars, ms: performance.now() - started };
    };
    await runOnce(); // warm
    const runs = [];
    for (let i = 0; i < RUNS; i += 1) runs.push(await runOnce());
    return {
      mode: supportsBatch ? 'batch(actions[])' : 'one-call-per-action',
      scenario: 'login form: type, type, press Enter, wait_for url (4 logical steps)',
      modelTurns: runs[0].calls,
      resultBytes: runs[0].bytes,
      estTokens: Math.round(runs[0].chars / 4),
      mcpWallMsMedian: Math.round(median(runs.map((r) => r.ms))),
      hostRequests: host.hits.length / (RUNS + 1),
    };
  } finally {
    await client.close().catch(() => {});
    host.server.close();
  }
}

// ---- computer --------------------------------------------------------------
async function benchComputer() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-computer-'));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'scripts/computer-mcp/server.mjs')],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      CC_SESSION_ID: 'bench',
      CC_LOG_DIR: path.join(tmp, 'logs'),
      CC_STOP_FILE: path.join(tmp, 'stop'),
      CC_RECORDINGS_DIR: path.join(tmp, 'rec'),
      CORTEX_SCREEN_STREAM_DIR: path.join(tmp, 'stream'),
    },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'bench', version: '1' });
  await client.connect(transport);
  const out = {};
  try {
    const tools = (await client.listTools()).tools;
    const shot = tools.find((tool) => tool.name === 'screenshot');
    // display:0 forces a direct capture (bypasses the warm stream), so the
    // measurement is the capture+encode path, not a cache read.
    const timings = [];
    let sample = null;
    let failure = '';
    for (let i = 0; i < RUNS; i += 1) {
      const started = performance.now();
      const result = await client.callTool({ name: 'screenshot', arguments: { display: 1 } });
      const ms = performance.now() - started;
      const image = (result.content ?? []).find((part) => part.type === 'image');
      if (!image) { failure = (result.content?.[0]?.text ?? 'no image').slice(0, 160); continue; }
      timings.push(ms);
      sample = image;
    }
    out.screenshot = sample
      ? {
        mimeType: sample.mimeType,
        bytes: Buffer.byteLength(sample.data, 'utf8'),
        msMedian: Math.round(median(timings)),
        supportsMaxWidth: Boolean(shot?.inputSchema?.properties?.maxWidth),
      }
      : { error: failure };

    if (shot?.inputSchema?.properties?.maxWidth) {
      const t = [];
      let img = null;
      for (let i = 0; i < RUNS; i += 1) {
        const started = performance.now();
        const result = await client.callTool({ name: 'screenshot', arguments: { display: 1, maxWidth: 1280 } });
        t.push(performance.now() - started);
        img = (result.content ?? []).find((part) => part.type === 'image') ?? img;
      }
      if (img) out.screenshotMaxWidth1280 = { mimeType: img.mimeType, bytes: Buffer.byteLength(img.data, 'utf8'), msMedian: Math.round(median(t)) };
    }

    const batchTool = tools.find((tool) => tool.name === 'batch');
    const steps = Array.from({ length: 5 }, () => ({ tool: 'get_cursor_position', args: {} }));
    let calls = 0;
    let bytes = 0;
    const started = performance.now();
    if (batchTool) {
      const result = await client.callTool({ name: 'batch', arguments: { steps } });
      if (result.isError) throw new Error(`batch failed: ${JSON.stringify(result.content)}`);
      calls = 1; bytes = textBytes(result);
    } else {
      for (const step of steps) {
        const result = await client.callTool({ name: step.tool, arguments: step.args });
        calls += 1; bytes += textBytes(result);
      }
    }
    out.fiveReads = {
      mode: batchTool ? 'batch' : 'one-call-per-step',
      modelTurns: calls,
      resultBytes: bytes,
      mcpWallMs: Math.round(performance.now() - started),
    };
  } finally {
    await client.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return out;
}

const report = { label, at: new Date().toISOString(), runs: RUNS };
report.browser = await benchBrowser().catch((error) => ({ error: String(error?.message || error) }));
report.computer = await benchComputer().catch((error) => ({ error: String(error?.message || error) }));
console.log(JSON.stringify(report, null, 2));
if (outFile) fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
process.exit(0);

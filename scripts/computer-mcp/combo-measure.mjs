#!/usr/bin/env node
// Combo measurement: one spoken-style combo through the real computer MCP
// server, timed per step. Combo: mo github -> xem trending.
// Boots server.mjs over stdio, drives Safari to github.com/trending, saves a
// screenshot, and cross-checks with an independent curl oracle.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const execFileAsync = promisify(execFile);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(ROOT, 'server.mjs');
const SHOT_PATH = '/tmp/combo-github-trending.png';

function startServer() {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, CC_SESSION_ID: 'combo-measure', ELECTRON_RUN_AS_NODE: '1' },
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
      try { message = JSON.parse(line); } catch { continue; }
      if (message && message.id !== undefined && pending.has(message.id)) {
        const { resolve } = pending.get(message.id);
        pending.delete(message.id);
        resolve(message);
      }
    }
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout: ${method}`)); }, 60_000);
    pending.set(id, { resolve: (m) => { clearTimeout(timer); resolve(m); } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  return {
    child, call,
    notify: (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`),
    stop: () => { try { child.kill('SIGTERM'); } catch {} },
  };
}

const rows = [];
// Skydive-style narration: every action carries a short present-progressive
// title (the `title` param of cua_repl's js tool) shown while it runs —
// printed here AND drawn directly on screen via the caption overlay
// (scripts/computer-mcp/overlay-caption.swift; build: swiftc -O -o
// /tmp/caption-overlay overlay-caption.swift), the same mechanism as
// Skydive's DesktopDrawingOverlay: transparent click-through panel.
import { spawn as spawnDetached, execFileSync as execSync } from 'node:child_process';
const OVERLAY_BIN = path.join(ROOT, 'caption-daemon-bin');
// Persistent on-screen caption: stays until the next step replaces it,
// `captionHide()` clears it, or the user presses Esc.
function caption(text) {
  try {
    if (!fs.existsSync(OVERLAY_BIN)) {
      execSync('swiftc', ['-O', '-o', OVERLAY_BIN, path.join(ROOT, 'caption-daemon.swift')]);
    }
    const child = spawnDetached(OVERLAY_BIN, ['show', text], { stdio: 'ignore' });
    child.unref();
  } catch {}
}
function captionHide() {
  try {
    const child = spawnDetached(OVERLAY_BIN, ['hide'], { stdio: 'ignore' });
    child.unref();
  } catch {}
}
async function step(server, label, title, tool, args) {
  console.log(`▸ ${title}…`);
  caption(title);
  const start = Date.now();
  const res = await server.call('tools/call', { name: tool, arguments: args });
  const ms = Date.now() - start;
  const first = res.result?.content?.[0];
  const summary = first?.type === 'image'
    ? `image (${(first.data ?? '').length} b64 chars)`
    : (first?.text ?? JSON.stringify(res.result ?? res.error ?? '')).slice(0, 120);
  rows.push({ label, ms, summary });
  if (res.error) throw new Error(`${label} failed: ${JSON.stringify(res.error)}`);
  return res;
}

const server = startServer();
try {
  await server.call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'combo-measure', version: '1' } });
  server.notify('notifications/initialized');
  await step(server, 'open Safari', 'Opening Safari', 'open_application', { name: 'Safari' });
  await step(server, 'wait launch', 'Waiting for Safari to launch', 'wait', { ms: 2000 });
  await step(server, 'focus address bar', 'Focusing the address bar', 'press_key', { key: 'cmd+l' });
  await step(server, 'type url', 'Opening the trending page', 'type_text', { text: 'github.com/trending\n' });
  await step(server, 'wait load', 'Waiting for the page to load', 'wait', { ms: 5000 });
  const shot = await step(server, 'screenshot', 'Reading the trending page', 'screenshot', {});
  await step(server, 'active window', 'Confirming the open page', 'get_active_window', {});
  const img = shot.result?.content?.[0];
  if (img?.type === 'image' && img.data) fs.writeFileSync(SHOT_PATH, Buffer.from(img.data, 'base64'));

  console.log('=== combo: mo github -> trending (ms) ===');
  let total = 0;
  for (const r of rows) { total += r.ms; console.log(`${String(r.ms).padStart(6)}  ${r.label}  :: ${r.summary}`); }
  console.log(`${String(total).padStart(6)}  TOTAL`);

  // Independent oracle: what SHOULD be on screen, as short name + one-line
  // descriptions — the same shape Skydive shows after a check.
  try {
    const { stdout } = await execFileAsync('curl', ['-sL', '--max-time', '20', 'https://github.com/trending'], { maxBuffer: 8 * 1024 * 1024 });
    const articles = stdout.match(/<article[\s\S]*?<\/article>/g) ?? [];
    const seen = new Set();
    const items = [];
    for (const a of articles) {
      const href = a.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^"]+)"/);
      const repo = href?.[1] ?? '';
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || seen.has(repo)) continue;
      if (/^(apps|features|topics|sponsors)\//.test(repo)) continue;
      seen.add(repo);
      const p = a.match(/<p[^>]*>([\s\S]*?)<\/p>/);
      const raw = p ? p[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '(no description)';
      const desc = raw.replace(/^(Sponsor\s+)?Star\s+[\w.-]+\s*\/\s*[\w.-]+\s*/, '') || '(no description)';
      items.push({ repo, desc });
      if (items.length >= 5) break;
    }
    console.log('=== trending now (name — short description) ===');
    for (const { repo, desc } of items) console.log(`- ${repo} — ${desc.slice(0, 140)}`);
  } catch (e) { console.log(`oracle fetch failed: ${e.message}`); }
  console.log(`screenshot: ${SHOT_PATH}`);
  console.log('COMBO-OK');
  captionHide();
} finally {
  captionHide();
  server.stop();
}

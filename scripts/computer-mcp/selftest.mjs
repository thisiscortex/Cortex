#!/usr/bin/env node
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const options = parseArgs(process.argv.slice(2));
const nodeBin = options.node || process.env.MCP_NODE || process.execPath;
const serverPath = path.resolve(options.server || path.join(HERE, 'server.mjs'));
const timeoutMs = Number(options.timeoutMs || 10_000);

let settled = false;
let stdout = '';
let stderr = '';
let buffer = '';

const child = spawn(nodeBin, [serverPath], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  windowsHide: true,
});

const timer = setTimeout(() => fail(`timed out after ${timeoutMs}ms`), timeoutMs);
timer.unref?.();

child.stdout.on('data', (chunk) => {
  const text = chunk.toString('utf8');
  stdout += text;
  buffer += text;
  drain();
});
child.stderr.on('data', (chunk) => {
  stderr += chunk.toString('utf8');
});
child.on('error', (err) => fail(err.message));
child.on('exit', (code) => {
  if (!settled) fail(`server exited before selftest completed (code ${code})`);
});

send({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'computer-control-selftest', version: '1.0.0' },
  },
});

function drain() {
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    handleMessage(msg);
  }
}

function handleMessage(msg) {
  if (msg.id === 1) {
    if (msg.error) {
      fail(`initialize failed: ${messageError(msg.error)}`);
      return;
    }
    send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    send({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_screen_size', arguments: {} },
    });
    return;
  }

  if (msg.id !== 2) return;
  if (msg.error) {
    fail(`get_screen_size failed: ${messageError(msg.error)}`);
    return;
  }
  const text = msg.result?.content?.find?.((item) => item?.type === 'text')?.text || '';
  let size;
  try {
    size = JSON.parse(text);
  } catch {
    fail(`get_screen_size returned non-JSON text: ${text || '<empty>'}`);
    return;
  }
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) {
    fail(`invalid screen size: ${JSON.stringify(size)}`);
    return;
  }
  succeed(`computer-control selftest ok: ${size.width}x${size.height} ${size.platform || process.platform}`);
}

function send(msg) {
  child.stdin.write(JSON.stringify(msg) + '\n');
}

function succeed(message) {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  console.log(message);
  shutdown(0);
}

function fail(message) {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  const detail = [
    message,
    stderr.trim() ? `stderr: ${stderr.trim().slice(-1000)}` : '',
    stdout.trim() ? `stdout: ${stdout.trim().slice(-1000)}` : '',
  ].filter(Boolean).join('\n');
  console.error(`computer-control selftest failed: ${detail}`);
  shutdown(1);
}

function shutdown(code) {
  try {
    child.stdin.end();
  } catch {}
  try {
    child.kill('SIGTERM');
  } catch {}
  setTimeout(() => process.exit(code), 25).unref?.();
}

function messageError(error) {
  if (!error) return 'unknown error';
  if (typeof error === 'string') return error;
  return error.message || JSON.stringify(error);
}

function parseArgs(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--node') out.node = args[++i];
    else if (arg === '--server') out.server = args[++i];
    else if (arg === '--timeout-ms') out.timeoutMs = args[++i];
  }
  return out;
}

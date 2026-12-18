#!/usr/bin/env node
// Watch Skydive's real request pattern while you drive it by hand.
// Captures only metadata (no TLS break, no IPC hijack, no sudo):
//   - every 500ms: TCP connections of the Codex/Skydive processes
//     (remote host:port, state) via lsof
//   - every 2s: per-process byte counters via nettop batch mode
//   - file events under ~/.codex/computer-use/sessions (session start/stop)
//   - unix-socket peers on computeruse.sock (session markers)
// Usage:
//   node scripts/analyze-skydive-traffic.mjs [--seconds 180] [--out /tmp/skydive-watch.jsonl]
//   1. run it, 2) do ONE Skydive task, 3) Ctrl-C (or wait), 4) hand the .jsonl to the agent.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
}
const SECONDS = Number(flag('--seconds', '180'));
const OUT = flag('--out', '/tmp/skydive-watch.jsonl');

const HOME = os.homedir();
const SOCK = path.join(HOME, 'Library/Group Containers/2DC432GLL2.com.openai.sky.CUAService/IPC/computeruse.sock');
const SESSIONS = path.join(HOME, '.codex/computer-use/sessions');

function run(cmd, cmdArgs, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFile(cmd, cmdArgs, { timeout: timeoutMs }, (err, stdout) => {
      resolve(err ? '' : String(stdout || ''));
    });
  });
}

async function targetPids() {
  // Capitalized on purpose: lowercase 'codex' would match this very watcher's
  // own shell history and self-observe. Covers the service, its UI client,
  // and the Codex/ChatGPT app processes that own the cloud HTTPS/SSE
  // connections during a Skydive run. NOTE: never match bare 'Aperitif' --
  // Google Chrome embeds helpers with the same Chromium base name and would
  // flood the capture with browser noise (that pollution ruined one run).
  const out = await run('pgrep', ['-f', 'SkyComputerUse|Codex Framework|Contents/MacOS/Codex|Contents/MacOS/ChatGPT|/ChatGPT.app/']);
  return out.split('\n').map((s) => s.trim()).filter(Boolean).map(Number).filter((n) => Number.isFinite(n) && n > 0);
}

async function ipSnapshot(pids, proto) {
  // proto: 'TCP' for HTTPS/SSE, 'UDP' for WebRTC/STUN/TURN if Skydive opens
  // any during the run. Scoped to target pids; each call costs ~10ms.
  if (!pids.length) return [];
  const selectors = [];
  for (const pid of pids) selectors.push('-p', String(pid));
  const flag = proto === 'UDP' ? '-iUDP' : '-iTCP';
  const out = await run('lsof', ['-a', ...selectors, flag, '-P', '-n']);
  const rows = [];
  for (const line of out.split('\n').slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 9) continue;
    const [command, pid, , , , , , , name] = parts;
    const state = parts[parts.length - 1];
    rows.push({ cmd: command, pid: Number(pid), peer: name, state });
  }
  return rows;
}

async function nettopSample(pids) {
  // nettop batch costs ~5s per sample: NEVER await this in the fast tick.
  // The slow sampler below runs it concurrently and emits 'flow' on completion.
  const out = await run('/usr/bin/nettop', ['-P', '-L', '1', '-d', '-x', '-J', 'bytes_in,bytes_out'], 30000);
  const rows = [];
  const wanted = new Set(pids);
  for (const line of out.split('\n')) {
    if (!line) continue;
    // csv rows look like: process.pid,bytes_in,bytes_out,  (header: ,bytes_in,bytes_out,)
    const cols = line.split(',');
    if (cols.length < 3) continue;
    const procPid = cols[0];
    const dot = procPid.lastIndexOf('.');
    if (dot === -1) continue; // header line
    const pid = Number(procPid.slice(dot + 1));
    if (!wanted.has(pid)) continue;
    rows.push({ pid, proc: procPid.slice(0, dot), in: Number(cols[1]) || 0, out: Number(cols[2]) || 0 });
  }
  return rows;
}

function sessionFiles() {
  try {
    return fs.readdirSync(SESSIONS).map((f) => {
      const st = fs.statSync(path.join(SESSIONS, f));
      return { file: f, mtime: st.mtimeMs };
    });
  } catch {
    return [];
  }
}

async function socketPeers() {
  // Ask lsof about the socket path directly: a full `lsof -U` table scan
  // costs seconds per tick and blurs request cadence.
  const out = await run('lsof', [SOCK]);
  let peers = 0;
  for (const line of out.split('\n').slice(1)) {
    if (line.trim()) peers += 1;
  }
  return { present: peers > 0, endpoints: peers };
}

const startedAt = Date.now();
const t0 = new Date().toISOString();
const fh = fs.openSync(OUT, 'w');
function emit(type, data) {
  fs.writeSync(fh, JSON.stringify({ t: Date.now() - startedAt, type, ...data }) + '\n');
}

emit('start', { iso: t0, seconds: SECONDS, out: OUT, sock: SOCK });
console.log(`watching Skydive traffic for ${SECONDS}s -> ${OUT}`);
console.log('Do ONE Skydive task now. Press Ctrl-C to stop early.');

let lastFiles = new Map(sessionFiles().map((f) => [f.file, f.mtime]));
const deadline = startedAt + SECONDS * 1000;
let tick = 0;

// Slow byte sampler runs CONCURRENTLY with the fast tick: nettop batch mode
// costs ~5s per sample, so awaiting it here would smear every request edge.
// Each completed sample emits its own 'flow' event with the tick at finish.
let slowActive = false;
async function slowLoop() {
  while (Date.now() < deadline) {
    if (!slowActive) {
      slowActive = true;
      const atTick = tick;
      try {
        const flow = await nettopSample(await targetPids());
        if (flow.length) emit('flow', { tick: atTick, flow });
      } catch { /* a failed byte sample must not kill the watch */ }
      slowActive = false;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}
const slow = slowLoop();

for (;;) {
  const now = Date.now();
  if (now >= deadline) break;
  const pids = await targetPids();
  // TCP = HTTPS/SSE request edges; UDP = WebRTC/STUN/TURN if any appears.
  // SSE shows up as one long-lived TCP/443 peer across many ticks, while
  // request/response churn shows as peers appearing and disappearing.
  const [tcp, udp, peers] = await Promise.all([
    ipSnapshot(pids, 'TCP'),
    ipSnapshot(pids, 'UDP'),
    socketPeers(),
  ]);
  emit('poll', { tick, pids, tcpCount: tcp.length, tcp, udpCount: udp.length, udp, sock: peers });
  // Every ~10s, attribute pid->process so analysis can separate the Codex
  // app from on-machine browser noise without guessing from socket rows.
  if (tick % 20 === 0 && pids.length) {
    const ps = await run('ps', ['-o', 'pid=,comm=', ...pids.map(String)]);
    const procs = {};
    for (const line of ps.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(.+)$/);
      if (m) procs[m[1]] = m[2];
    }
    emit('procs', { tick, procs });
  }
  const current = new Map(sessionFiles().map((f) => [f.file, f.mtime]));
  for (const [file, mtime] of current) {
    if (!lastFiles.has(file)) emit('session', { event: 'created', file });
    else if (lastFiles.get(file) !== mtime) emit('session', { event: 'modified', file });
  }
  lastFiles = current;
  tick += 1;
  const elapsed = Date.now() - now;
  await new Promise((r) => setTimeout(r, Math.max(0, 500 - elapsed)));
}
await slow;

emit('end', { iso: new Date().toISOString(), ticks: tick });
fs.closeSync(fh);
console.log(`done: ${OUT}`);

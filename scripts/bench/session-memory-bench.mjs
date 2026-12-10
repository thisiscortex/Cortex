import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const defaults = { standalone: '.next/standalone', port: 3197, sessions: 60, provider: 'codex' };
const options = { ...defaults };
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]?.replace(/^--/, '');
  if (!Object.hasOwn(defaults, key) && key !== 'json') throw new Error(`Unknown argument: ${process.argv[i]}`);
  if (!process.argv[i + 1]) throw new Error(`Missing value for --${key}`);
  options[key] = process.argv[i + 1];
}
options.port = Number(options.port);
options.sessions = Number(options.sessions);
if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('Invalid --port');
if (!Number.isInteger(options.sessions) || options.sessions < 1) throw new Error('Invalid --sessions');
if (!['codex', 'claude'].includes(options.provider)) throw new Error('Provider must be codex or claude');
const defaultStandalone = path.resolve(options.standalone);
if (!fs.existsSync(defaultStandalone) && options.standalone === defaults.standalone) {
  const roots = fs.existsSync('dist-electron') ? fs.readdirSync('dist-electron') : [];
  for (const root of roots) {
    const directory = path.join('dist-electron', root);
    if (!fs.statSync(directory).isDirectory()) continue;
    const app = fs.readdirSync(directory).find((name) => name.endsWith('.app'));
    if (app) {
      options.standalone = path.join(directory, app, 'Contents', 'Resources', 'standalone');
      break;
    }
  }
}
const standalone = path.resolve(options.standalone);
if (!fs.existsSync(path.join(standalone, 'server.js'))) throw new Error(`Standalone server not found: ${standalone}`);
// The standalone server resets connections under Node 20, so require Node 22+.
const node = process.env.CORTEX_BENCH_NODE || process.execPath;
const nodeMajor = Number(execFileSync(node, ['-p', 'process.versions.node'], { encoding: 'utf8' }).split('.')[0]);
if (!(nodeMajor >= 22)) {
  throw new Error(`Node 22+ required for the standalone server (got ${node} v${nodeMajor}); set CORTEX_BENCH_NODE`);
}
const base = `http://127.0.0.1:${options.port}`;
const listenerPid = () => {
  try {
    return Number(execFileSync('lsof', ['-ti', `tcp:${options.port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split('\n')[0]) || null;
  } catch { return null; }
};
if (listenerPid()) throw new Error(`Port ${options.port} already has a LISTEN process`);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-bench-'));
const child = spawn(node, ['server.js'], {
  cwd: standalone,
  detached: true,
  env: {
    ...process.env, NODE_ENV: 'production', PORT: String(options.port), HOSTNAME: '127.0.0.1',
    CORTEX_PROJECT_DIR: dataDir, CORTEX_DATA_DIR: dataDir,
  },
  stdio: ['ignore', 'ignore', 'ignore'],
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let interrupted = false;
const interrupt = () => { interrupted = true; };
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
const checkInterrupt = () => { if (interrupted) throw new Error('Benchmark interrupted'); };
const footprint = () => {
  const pid = listenerPid();
  if (!pid) throw new Error(`No process is LISTENING on port ${options.port}`);
  const output = execFileSync('footprint', [String(pid)], { encoding: 'utf8' });
  const match = output.match(/Footprint:\s*([\d.]+)\s*(MB|GB)/);
  if (!match) throw new Error(`Cannot read footprint for PID ${pid}`);
  return Math.round(Number(match[1]) * (match[2] === 'GB' ? 1024 : 1));
};
// Keep the original root-footprint metric comparable, but also expose children
// so offloading work cannot masquerade as a smaller total working set.
const familyRss = () => {
  const root = listenerPid();
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' }).trim().split('\n')
    .map(line => line.trim().split(/\s+/).map(Number));
  const included = new Set([root]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pid, parent] of rows) if (included.has(parent) && !included.has(pid)) { included.add(pid); changed = true; }
  }
  const children = rows.filter(([pid]) => pid !== root && included.has(pid));
  const sum = rows.filter(([pid]) => included.has(pid)).reduce((total, row) => total + row[2], 0);
  return { totalRssMB: Math.round(sum / 1024), childCount: children.length,
    childRssMB: Math.round(children.reduce((total, row) => total + row[2], 0) / 1024) };
};
const request = async (route) => {
  checkInterrupt();
  const start = performance.now();
  const response = await fetch(base + route);
  const body = await response.arrayBuffer();
  return { ms: performance.now() - start, status: response.status, bytes: body.byteLength, body };
};
const summarize = (rows) => {
  const latency = rows.map((row) => row.ms).sort((a, b) => a - b);
  const count = (p) => latency.length ? Math.round(latency[Math.min(latency.length - 1, Math.floor(latency.length * p))]) : null;
  const statuses = {};
  for (const row of rows) statuses[row.status] = (statuses[row.status] || 0) + 1;
  return {
    count: rows.length, latencyMs: { p50: count(.5), p90: count(.9), max: count(1) },
    responseBytes: { total: rows.reduce((sum, row) => sum + row.bytes, 0), max: Math.max(0, ...rows.map((row) => row.bytes)) },
    statuses,
  };
};
async function stop() {
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  for (let i = 0; i < 30 && listenerPid(); i++) await sleep(100);
  if (listenerPid()) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
}

try {
  let ready = false;
  for (let i = 0; i < 120; i++) {
    checkInterrupt();
    if (child.exitCode !== null) throw new Error(`Standalone server exited with ${child.exitCode}`);
    try { await fetch(base + '/api/status'); ready = true; break; } catch { await sleep(250); }
  }
  if (!ready) throw new Error('Standalone server did not become ready');
  await sleep(1500);
  const result = { standalone, provider: options.provider, requestedSessions: options.sessions, port: options.port };
  result.idleFootprintMB = footprint();
  const projects = await request(`/api/projects?provider=${options.provider}`);
  result.projects = { ...summarize([projects]), footprintMB: footprint() };
  if (projects.status !== 200) throw new Error(`Projects request returned HTTP ${projects.status}`);
  const catalog = JSON.parse(Buffer.from(projects.body).toString('utf8'));
  const sessions = catalog.flatMap((project) => (project.sessions || []).map((session) => ({
    slug: project.slug, ...session,
  }))).sort((a, b) => b.mtime - a.mtime).slice(0, options.sessions);
  const route = (session) => `/api/session/${encodeURIComponent(session.slug)}/${encodeURIComponent(session.sessionId)}?provider=${options.provider}`;
  const cold = [];
  for (const session of sessions) cold.push(await request(route(session)));
  result.cold = { ...summarize(cold), footprintMB: footprint(), familyRss: familyRss() };
  const warm = [];
  for (const session of sessions.slice(0, 10)) warm.push(await request(route(session)));
  result.warm = { ...summarize(warm), footprintMB: footprint(), familyRss: familyRss() };
  await sleep(5000);
  result.settledFootprintMB = footprint();
  result.settledFamilyRss = familyRss();
  if (options.json) fs.writeFileSync(path.resolve(options.json), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  if (Object.keys(result.cold.statuses).some((status) => status !== '200')
    || Object.keys(result.warm.statuses).some((status) => status !== '200')) process.exitCode = 1;
} finally {
  await stop();
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
  if (listenerPid()) throw new Error(`Benchmark server is still listening on port ${options.port}`);
}

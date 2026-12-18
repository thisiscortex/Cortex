import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Real-app browser latency bench. Point it at a RUNNING Cortex's Electron
// browser bridge (find the port with `lsof -a -p <pid> -iTCP -sTCP:LISTEN`; the
// right one answers GET /api/internal-browser). It serves a throwaway local
// login page, times each bridge action, then times the same four steps through
// the repo cortex-mcp as four calls and as one batch. Usage:
//   node scripts/bench/browser-actions-real.mjs http://127.0.0.1:<port>/api/internal-browser [runs]
// Needs a browser view that can take input; a hidden view still times correctly
// because the page uses fixed-position controls and waits on a selector.

const BRIDGE = process.argv[2];
const RUNS = Number(process.argv[3] || 6);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!BRIDGE) { console.error('usage: node scripts/bench/browser-actions-real.mjs <bridge-url> [runs]'); process.exit(2); }

const site = http.createServer((req, res) => {
  if (req.url.startsWith('/submit')) {
    setTimeout(() => { res.statusCode = 302; res.setHeader('Location', '/dashboard'); res.end(); }, 120);
    return;
  }
  res.setHeader('Content-Type', 'text/html');
  if (req.url.startsWith('/dashboard')) return res.end('<title>Dashboard</title><h1>Welcome</h1>');
  res.end('<title>Login</title><body style="margin:0"><form action="/submit" method="get"><input id="email" name="e" style="position:fixed;left:0;top:0;width:60px"><input id="password" type="password" name="p" style="position:fixed;left:0;top:30px;width:60px"><button id="go" style="position:fixed;left:0;top:60px;width:60px;height:24px">Go</button></form>');
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${site.address().port}`;

const post = async (body) => {
  const t = performance.now();
  const res = await fetch(BRIDGE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { ms: performance.now() - t, ok: res.ok, json };
};
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const reset = async () => { const r = await post({ action: 'navigate', url: `${base}/login`, settle: { state: 'load' } }); if (!r.ok) throw new Error(JSON.stringify(r.json)); };

const out = { base };
try {
  await reset();
  // A: direct Electron timing per action
  const per = { type1: [], type2: [], press: [], wait: [], total: [], snapBytes: [] };
  for (let i = 0; i < RUNS; i += 1) {
    await reset();
    const t0 = performance.now();
    const a = await post({ action: 'type', selector: '#email', text: 'user@example.com' });
    const b = await post({ action: 'type', selector: '#password', text: 'hunter2hunter2' });
    const c = await post({ action: 'click', selector: '#go' });
    const d = await post({ action: 'wait-for', selector: '#go', timeoutMs: 5000 });
    per.total.push(performance.now() - t0);
    if (!a.ok || !b.ok || !c.ok || !d.ok || d.json.matched !== true) throw new Error(`step failed ${JSON.stringify([a.json, b.json, c.json, d.json].map((j) => j.error || j.matched))}`);
    per.type1.push(a.ms); per.type2.push(b.ms); per.press.push(c.ms); per.wait.push(d.ms);
    per.snapBytes.push(JSON.stringify(a.json).length);
  }
  out.electronDirect = Object.fromEntries(Object.entries(per).map(([k, v]) => [k, Math.round(med(v))]));

  // B: through the repo cortex-mcp (new code) against the real bridge
  const url = new URL(BRIDGE);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'scripts/cortex-mcp/server.mjs')],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', CORTEX_CAPABILITY_ORIGIN: url.origin, CORTEX_BROWSER_CAPABILITY: 'bench',
      CORTEX_BROWSER_AGENT_ACTIONS: JSON.stringify(['start', 'navigate', 'page-text', 'query-elements', 'click', 'type', 'press', 'scroll', 'hover', 'wait-for']) },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'bench', version: '1' });
  await client.connect(transport);
  const steps = [
    { action: 'type', selector: '#email', text: 'user@example.com' },
    { action: 'type', selector: '#password', text: 'hunter2hunter2' },
    { action: 'click', selector: '#go' },
    { action: 'wait_for', selector: '#go', timeoutMs: 5000 },
  ];
  const bytes = (r) => (r.content ?? []).reduce((s, p) => s + (p.text?.length ?? 0), 0);
  const seq = []; const bat = []; let seqBytes = 0; let batBytes = 0;
  for (let i = 0; i < RUNS; i += 1) {
    await reset();
    let t = performance.now(); seqBytes = 0;
    for (const s of steps) { const r = await client.callTool({ name: 'browser_act', arguments: s }); if (r.isError) throw new Error(JSON.stringify(r.content)); seqBytes += bytes(r); }
    seq.push(performance.now() - t);
    await reset();
    t = performance.now();
    const r = await client.callTool({ name: 'browser_act', arguments: { action: 'batch', actions: steps } });
    if (r.isError) throw new Error(JSON.stringify(r.content));
    batBytes = bytes(r); bat.push(performance.now() - t);
  }
  out.viaMcp = { sequentialMsMedian: Math.round(med(seq)), sequentialBytes: seqBytes, sequentialTurns: 4, batchMsMedian: Math.round(med(bat)), batchBytes: batBytes, batchTurns: 1 };
  await client.close();
} finally {
  await post({ action: 'stop' }).catch(() => {});
  site.close();
}
console.log(JSON.stringify(out, null, 2));
process.exit(0);

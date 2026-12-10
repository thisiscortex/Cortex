import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomBytes, createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import electronPath from 'electron';

const root = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-sidebar-e2e-'));
const provider = path.join(scratch, 'provider');
const state = path.join(scratch, 'state');
const cwd = path.join(scratch, 'source');
for (const dir of [provider, state, cwd, path.join(scratch, 'ui-created')]) fs.mkdirSync(dir, { recursive: true });
const sessionId = '12345678-1234-4234-8234-123456789abc';
const rollout = path.join(provider, 'codex', 'sessions', '2026', '10', `rollout-2026-10-23T10-00-00-${sessionId}.jsonl`);
fs.mkdirSync(path.dirname(rollout), { recursive: true });
fs.writeFileSync(rollout, [
  { type: 'session_meta', payload: { id: sessionId, cwd, model: 'fixture-model' } },
  { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Sidebar E2E session' }] } },
  { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Sidebar E2E final answer' }] } },
].map(JSON.stringify).join('\n') + '\n');
fs.writeFileSync(path.join(state, 'settings.json'), JSON.stringify({ defaultProvider: 'codex', knowledgeGraphInitialBuildDone: true, language: 'en' }));
const freePort = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
const port = Number(process.env.CORTEX_SIDEBAR_E2E_PORT) || await freePort(), bridgePort = await freePort();
const origin = `http://127.0.0.1:${port}`;
const secret = randomBytes(32).toString('base64url');
const turnId = 'sidebar-e2e-authorized-turn';
const authoritySessionId = 'sidebar-e2e-agent-controller';
// Test-only authority fixture in the isolated Next process. Never installed in the app.
const preload = path.join(scratch, 'authority.cjs');
fs.writeFileSync(preload, `
const turnId=${JSON.stringify(turnId)}, sessionId=${JSON.stringify(authoritySessionId)};
globalThis.__claudeSessionApprovalTurns = new Map([[turnId, { sessionId, permissionMode:'default', pendingIds:new Set(), generation:1, send(){} }]]);
globalThis.__cortexActiveTurnControls = new Map([[turnId, { turnId, displayId:turnId, provider:'codex', sessionId, state:'running', startedAt:Date.now(), stopRequested:false, resumable:true, receipts:new Map() }]]);
`);
const claims = Buffer.from(JSON.stringify({ sessionId: authoritySessionId, origin: `http://localhost:${port}`, nonce: randomBytes(16).toString('base64url') })).toString('base64url');
const capability = `v1.${claims}.${createHmac('sha256', secret).update(`v1.${claims}`).digest('base64url')}`;
const env = { ...process.env, NODE_ENV: 'development', PORT: String(port), CORTEX_PROJECT_DIR: state, CORTEX_DATA_DIR: path.join(scratch, 'data'), CORTEX_SESSION_CATALOG_TEST_MODE: '1', CORTEX_SESSION_CATALOG_TEST_ROOT: provider,
  CORTEX_BROWSER_CAPABILITY_SECRET: secret, ELECTRON_SESSION_OPEN_URL: `http://127.0.0.1:${bridgePort}`, ELECTRON_SESSION_OPEN_TOKEN: randomBytes(32).toString('hex'),
  CORTEX_E2E_ROOT: scratch, CORTEX_E2E_ORIGIN: origin, CORTEX_E2E_CAPABILITY: capability, CORTEX_E2E_TURN: turnId, CORTEX_E2E_SESSION: sessionId,
};
const log = fs.openSync(path.join(scratch, 'next.log'), 'w');
const server = spawn(process.execPath.includes('bun') ? 'node' : process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env: { ...env, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require=${preload}` }, detached: true, stdio: ['ignore', log, log] });
const electronLog = fs.openSync(path.join(scratch, 'electron.log'), 'w');
let electron;
try {
  const deadline = Date.now() + 180_000;
  while (true) {
    try { const response = await fetch(`${origin}/api/status`, { signal: AbortSignal.timeout(2000) }); if (response.ok) break; } catch { /* startup/compile */ }
    if (Date.now() > deadline || server.exitCode !== null) throw new Error('Isolated Next server failed to start.');
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  // Compile the feature routes before UI interactions so first-use Fast Refresh
  // cannot interrupt a click or receipt during this dev-runtime test.
  await fetch(origin);
  const projects = await (await fetch(`${origin}/api/projects?provider=codex`)).json();
  const fixture = projects.find(project => project.sessions.some(session => session.sessionId === sessionId));
  assert.ok(fixture, 'The disposable rollout must be readable by the real provider engine.');
  await fetch(`${origin}/api/cortex-tools`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await fetch(`${origin}/api/session/${encodeURIComponent(fixture.slug)}/${sessionId}/page?provider=codex&limit=200&direction=backward`);
  console.log(`Isolated Next ready; running Electron/MCP E2E. Evidence: ${scratch}`);
  const electronEnv = { ...env }; delete electronEnv.ELECTRON_RUN_AS_NODE;
  electron = spawn(electronPath, [path.join(root, 'scripts/sidebar-e2e-main.cjs')], { cwd: root, env: electronEnv, detached: true, stdio: ['ignore', electronLog, electronLog] });
  const deadline2 = Date.now() + 180_000;
  while (electron.exitCode === null && Date.now() < deadline2) await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(electron.exitCode, 0, `Electron E2E failed; inspect ${scratch}/electron.log`);
  const report = JSON.parse(fs.readFileSync(path.join(scratch, 'result.json'), 'utf8'));
  assert.equal(report.ok, true, JSON.stringify(report));
  console.log(JSON.stringify({ ...report, evidence: scratch }, null, 2));
} finally {
  for (const child of [electron, server]) if (child?.pid) { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* Already exited. */ } }
  fs.closeSync(log); fs.closeSync(electronLog);
}

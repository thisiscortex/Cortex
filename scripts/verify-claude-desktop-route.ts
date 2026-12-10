import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-desktop-route-'));
process.env.CORTEX_PROJECT_DIR = root;
process.env.ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN = 'a'.repeat(64);
const { GET, POST } = await import('../app/api/session/[slug]/[sessionId]/external-runtime/route');
const { createClaudeDesktopRuntime } = await import('../lib/external-session/claude-desktop-runtime');
const { registerActiveTurn, unregisterActiveTurn } = await import('../lib/turn-control-registry');
const desktopId = 'local_de9d10cb-8a9d-4b99-a5ab-fef24d5a2f3e';
let actions = 0;
globalThis.__cortexClaudeDesktopRuntime = createClaudeDesktopRuntime({
  resolve: (slug, id) => slug === 'fixture' && id === 'fixture-id'
    ? { cliSessionId: id, desktopSessionId: desktopId, generation: 'frame' } : null,
  call: async (_id, action) => {
    if (action) { actions++; return { status: 'action_requested' }; }
    return { status: 'available', sessionId: desktopId, signature: 'a'.repeat(64), ownerKey: 'owner',
      appVersion: '2.26454.0', phase: 'running', canStop: true, permission: null, capabilities: { canStop: true, decisions: [] } };
  },
});
const context = { params: Promise.resolve({ slug: 'fixture', sessionId: 'fixture-id' }) };
const url = 'http://localhost/api/session/fixture/fixture-id/external-runtime?provider=claude';
const post = (body: string, headers: Record<string, string> = {}) => POST(new Request(url, { method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers }, body }), context);
try {
  assert.equal((await GET(new Request(url.replace('claude', 'codex')), context)).status, 400);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post(JSON.stringify({ action: 'connect', extra: 'x'.repeat(4096) }))).status, 400);
  assert.equal((await post('{"action":"connect"}', { Origin: 'https://example.org' })).status, 403);
  const connected = await post('{"action":"connect"}'); assert.equal(connected.status, 200);
  const first = await GET(new Request(url), context); assert.equal(first.status, 200);
  const body = await first.json(); assert(body.runtime.controlId); assert.equal(body.runtime.canStop, true);
  assert.equal((await GET(new Request(url, { headers: { 'If-None-Match': first.headers.get('etag')! } }), context)).status, 304);
  assert.equal((await post('{"action":"stop","controlId":"forged"}')).status, 403, 'localhost callers cannot self-approve');
  assert.equal((await post('{"action":"stop","controlId":"forged"}', { Authorization: `Bearer ${'a'.repeat(64)}` })).status, 409);
  const turn = registerActiveTurn({ turnId: 'owned-turn', provider: 'claude', slug: 'fixture', sessionId: 'fixture-id' });
  turn.beginRun(new AbortController());
  assert.equal((await post(JSON.stringify({ action: 'stop', controlId: body.runtime.controlId }), { Authorization: `Bearer ${'a'.repeat(64)}` })).status, 409);
  assert.equal((await GET(new Request(url), context)).status, 200);
  assert.equal(actions, 0);
  unregisterActiveTurn('owned-turn');
  console.log('Desktop route: provider/Origin/body boundaries, ETag, forged receipts and Cortex-owned turn isolation passed.');
} finally { delete globalThis.__cortexClaudeDesktopRuntime; fs.rmSync(root, { recursive: true, force: true }); }

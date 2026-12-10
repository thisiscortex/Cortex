import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error bun:test is available in the isolated verifier runtime.
import { mock } from 'bun:test';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-route-'));
const previousProject = process.env.CORTEX_PROJECT_DIR;
const previousData = process.env.CORTEX_DATA_DIR;
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
// Only the unrelated read adapter is substituted, to exercise the real route's
// final response budget without manufacturing an invalid Brain on disk.
mock.module('../lib/cortex-tools/read', () => ({ readCortexTool: async () => ({ oversized: 'x'.repeat(128 * 1024) }) }));
const { POST } = await import('../app/api/cortex-tools/route');
const { registerApprovalTurn, registerDelegatedApprovalTurn, unregisterApprovalTurn } = await import('../lib/approval-registry');
const { registerActiveTurn, unregisterActiveTurn, requestActiveTurnStop } = await import('../lib/turn-control-registry');
const { mintInternalBrowserCapability, revokeInternalBrowserCapabilities } = await import('../lib/internal-browser-capability');
const { registerDelegatedChild, unregisterDelegatedChild } = await import('../lib/session-delegation/children');
const { savePerspective, readPerspectiveAvatar, listPerspectives } = await import('../lib/perspectives/store');
const origin = 'http://localhost:3100';
const turn = 'brain-route-turn';
const session = 'brain-route-session';
const childTurn = 'brain-route-child';
registerApprovalTurn({ turnId: turn, sessionId: session, send: () => {} });
registerActiveTurn({ turnId: turn, provider: 'codex', slug: 'fixture', sessionId: session });
const capability = mintInternalBrowserCapability(session, origin);
function call(tool: string, args: Record<string, unknown> = {}, token = capability, turnId = turn) {
  return POST(new Request(`${origin}/api/cortex-tools`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': token, 'X-Cortex-Turn-Id': turnId }, body: JSON.stringify({ tool, arguments: args }) }));
}
async function successful(response: Response) {
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  return body;
}
try {
  assert.equal((await call('brain_list', {}, '')).status, 403, 'missing capability');
  assert.equal((await call('brain_list', {}, 'invalid-token')).status, 403, 'invalid capability');
  assert.equal((await call('brain_list', {}, mintInternalBrowserCapability('other-session', origin))).status, 403, 'capability session mismatch');
  const revoked = mintInternalBrowserCapability('revoked-brain-session', origin);
  revokeInternalBrowserCapabilities('revoked-brain-session');
  assert.equal((await call('brain_list', {}, revoked)).status, 403, 'revoked capability');
  assert.equal((await call('brain_list', { unknown: true })).status, 400);
  assert.equal((await call('brain_unknown')).status, 400);
  assert.equal((await call('brain_list', { query: 'x'.repeat(17_000) })).status, 413, 'ordinary tools retain 16 KiB input budget');

  const brain = savePerspective({ name: 'Route Fixture', summary: 'Fixture evidence', categories: ['operators'], domains: ['testing'], principles: [], calibration: { question: 'Why?', expectedAnswerPoints: [] }, markdown: '# Evidence\nFixture reasoning.', sources: [{ id: 'manual-1', kind: 'manual', title: 'Fixture', transcript: 'Evidence '.repeat(100) }] });
  const listing = await successful(await call('brain_list', { builtIn: false }));
  assert.equal(listing.brains.length, 1);
  assert.equal(listing.brains[0].id, brain.id);
  const detail = await successful(await call('brain_read', { id: brain.id }));
  assert.equal(detail.perspective.name, 'Route Fixture');
  assert.equal(detail.sources[0].transcriptFile, undefined, 'no local transcript path');
  const preferences = await successful(await call('brain_preferences_set', { pinnedIds: [brain.id], view: 'categories' }));
  assert.deepEqual(preferences.preferences.pinnedIds, [brain.id]);
  assert.equal((await successful(await call('brain_preferences_get'))).preferences.view, 'categories');

  // Large valid source text reaches schema validation. Invalid categories stop
  // before a job/provider is started, so this never invokes paid inference.
  const build = await call('brain_build_start', { requestId: 'route-build-fixture', kind: 'manual', categories: [], sources: [{ title: 'Fixture', transcript: 'Evidence '.repeat(3000) }] });
  assert.equal(build.status, 400, 'Brain build permits >16 KiB input then rejects invalid categories');
  assert.equal(listPerspectives().filter(row => !row.builtIn).length, 1);

  const png = Buffer.alloc(20_000);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  await successful(await call('brain_avatar_set', { id: brain.id, mimeType: 'image/png', dataBase64: png.toString('base64') }));
  assert.equal(readPerspectiveAvatar(brain.id)?.bytes.length, png.length, 'avatar >16 KiB accepted');
  const avatar = await successful(await call('brain_avatar_get', { id: brain.id }));
  assert.equal(avatar.bytes, png.length);
  assert.equal(avatar.dataBase64, undefined, 'avatar readback uses bounded URL metadata');
  assert.equal((await call('brain_avatar_set', { id: brain.id, mimeType: 'image/png', dataBase64: 'A'.repeat(2 * 1024 * 1024) })).status, 413);
  const oversized = await call('knowledge_graph_status');
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, 'response_too_large');

  registerDelegatedChild({ turnId: childTurn, rootTurnId: turn, depth: 1, cwd: root, origin, permissionMode: 'plan', isActive: () => true });
  registerDelegatedApprovalTurn({ turnId: childTurn, rootTurnId: turn, permissionMode: 'plan' });
  registerActiveTurn({ turnId: childTurn, provider: 'codex', slug: 'fixture', sessionId: childTurn });
  const childCapability = mintInternalBrowserCapability(childTurn, origin);
  await successful(await call('brain_list', {}, childCapability, childTurn));
  const childWrite = await call('brain_preferences_set', { view: 'list' }, childCapability, childTurn);
  assert.equal(childWrite.status, 403);
  assert.equal((await childWrite.json()).code, 'subagent_tool_forbidden');
  requestActiveTurnStop(turn);
  assert.equal((await call('brain_list')).status, 403, 'Stop expires turn authority even with valid token');
  console.log('Brain route verification passed: real authenticated POST, strict schema, input/output budgets, state readback, avatar and delegated access.');
} finally {
  unregisterActiveTurn(childTurn); unregisterApprovalTurn(childTurn); unregisterDelegatedChild(childTurn);
  unregisterActiveTurn(turn); unregisterApprovalTurn(turn);
  revokeInternalBrowserCapabilities(session); revokeInternalBrowserCapabilities(childTurn); revokeInternalBrowserCapabilities('other-session');
  if (previousProject === undefined) delete process.env.CORTEX_PROJECT_DIR; else process.env.CORTEX_PROJECT_DIR = previousProject;
  if (previousData === undefined) delete process.env.CORTEX_DATA_DIR; else process.env.CORTEX_DATA_DIR = previousData;
  fs.rmSync(root, { recursive: true, force: true });
}

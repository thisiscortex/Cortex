import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error bun:test is available in the isolated verifier runtime.
import { mock } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { __setReceiptDirectoryForTest } from '../lib/child-turn/receipts';
import { registerApprovalTurn, registerDelegatedApprovalTurn, resolvePending, unregisterApprovalTurn } from '../lib/approval-registry';
import { isActiveAuthorizedTurn } from '../lib/cortex-turn-authority';
import { mintInternalBrowserCapability } from '../lib/internal-browser-capability';
import { __resetDelegatedChildrenForTest, registerDelegatedChild, unregisterDelegatedChild } from '../lib/session-delegation/children';
import { DELEGATION_LIMITS } from '../lib/session-delegation/limits';
import { __resetSessionDelegationForTest, __setSessionDelegationRunnerForTest } from '../lib/session-delegation/service';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';
import { cortexMcpSpawnSpec } from '../lib/cortex-mcp';

/**
 * A delegated subagent gets its own Cortex MCP. It is identified by its own turn id, may read Cortex state and
 * (while a level remains) delegate again, and can do nothing else: no session/folder/CLI changes, no Council,
 * no browser. Its approval cards appear on the parent turn.
 */
const receiptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-subagent-receipts-'));
__setReceiptDirectoryForTest(receiptDir);
mock.module('../lib/cortex-tools/read', () => ({ readCortexTool: async (tool: string) => ({ tool, fixture: true }) }));

const { POST: toolsPost } = await import('../app/api/cortex-tools/route');
const { POST: delegationPost } = await import('../app/api/session-delegation/mcp/route');
const { GET: browserGet } = await import('../app/api/internal-browser/route');

const origin = 'http://localhost:3100';
const rootTurn = 'root-turn'; const rootSession = 'root-session';
const rootEvents: any[] = [];
registerApprovalTurn({ turnId: rootTurn, sessionId: rootSession, send: (event) => rootEvents.push(event), permissionMode: 'default' });
registerActiveTurn({ turnId: rootTurn, provider: 'codex', slug: 'project', sessionId: rootSession });
__resetSessionDelegationForTest();
__resetDelegatedChildrenForTest();

function startChild(turnId: string, depth: number) {
  let alive = true;
  registerDelegatedChild({ turnId, rootTurnId: rootTurn, depth, cwd: '/tmp/subagent-project', origin, permissionMode: 'plan', isActive: () => alive });
  registerDelegatedApprovalTurn({ turnId, rootTurnId: rootTurn, permissionMode: 'plan' });
  registerActiveTurn({ turnId, provider: 'codex', slug: 'project', sessionId: turnId });
  return {
    capability: mintInternalBrowserCapability(turnId, origin),
    stop() { alive = false; unregisterActiveTurn(turnId); unregisterApprovalTurn(turnId); unregisterDelegatedChild(turnId); },
  };
}
const toolCall = (turn: string, capability: string, tool: string, args: Record<string, unknown> = {}) => toolsPost(new Request(`${origin}/api/cortex-tools`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turn }, body: JSON.stringify({ tool, arguments: args }),
}));
const delegation = (turn: string, capability: string, tool: string, args: Record<string, unknown>) => delegationPost(new Request(`${origin}/api/session-delegation/mcp`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': capability, 'X-Cortex-Turn-Id': turn }, body: JSON.stringify({ tool, arguments: args }),
}));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- Identity: a subagent is a distinct, restricted principal.
const level1 = startChild('child-level-1', 1);
assert.equal(isActiveAuthorizedTurn('child-level-1', 'child-level-1'), false, 'host routes refuse a subagent by default');
assert.equal(isActiveAuthorizedTurn('child-level-1', 'child-level-1', { allowSubagent: true }), true, 'a route with a subagent policy can accept it');
assert.equal(isActiveAuthorizedTurn('child-level-1', rootSession, { allowSubagent: true }), false, 'its capability is not the parent session');
assert.equal(isActiveAuthorizedTurn(rootTurn, rootSession), true, 'the parent turn is unaffected');

// ---- cortex-tools: reads only.
assert.equal((await toolCall('child-level-1', level1.capability, 'knowledge_graph_status')).status, 200, 'a subagent can read Cortex state');
const forbidden: Array<[string, Record<string, unknown>]> = [
  ['session_rename', { name: 'x' }], ['session_pin', { provider: 'codex', slug: 's', conversationId: 'c', pinned: true }],
  ['project_rename', { provider: 'codex', slug: 's', name: 'n' }], ['folder_create', { provider: 'codex', cwd: '/tmp', name: 'n' }],
  ['font_size_set', { size: 'larger' }], ['project_appearance_set', { provider: 'codex', slug: 's', color: '#ff0000' }], ['project_tag_delete', { tagId: 'tag:work' }],
  ['folder_remove', { provider: 'codex', folderId: 'f' }], ['session_move', { provider: 'codex', slug: 's', conversationId: 'c', folderId: 'f' }],
  ['session_draft_open', { provider: 'codex' }], ['provider_cli_update', { provider: 'codex', action: 'update' }],
  ['provider_cli_update_cancel', { operationId: crypto.randomUUID() }], ['council_run', { query: 'x' }], ['council_cancel', { operationId: crypto.randomUUID() }],
];
for (const [tool, args] of forbidden) {
  const response = await toolCall('child-level-1', level1.capability, tool, args);
  const body = await response.json() as any;
  assert.equal(response.status, 403, `${tool} is refused for a subagent`);
  assert.equal(body.code, 'subagent_tool_forbidden', `${tool} is refused by the subagent policy`);
}
for (const tool of ['knowledge_graph_status', 'usage_summary', 'quota_status', 'provider_cli_status', 'tooling_inventory', 'folder_list', 'cortex_update_status']) {
  const response = await toolCall('child-level-1', level1.capability, tool, tool === 'quota_status' || tool === 'provider_cli_status' || tool === 'tooling_inventory' ? { provider: 'codex' } : tool === 'folder_list' ? { provider: 'codex' } : {});
  const body = await response.json() as any;
  // Some reads need the live app (folder_list reads the sidebar); what matters is the subagent policy let it through.
  assert.notEqual(body.code, 'subagent_tool_forbidden', `${tool} is allowed for a subagent`);
  assert.notEqual(response.status, 403, `${tool} is allowed for a subagent`);
}
// A capability minted for the parent's session is not valid for the child's turn.
assert.equal((await toolCall('child-level-1', mintInternalBrowserCapability(rootSession, origin), 'knowledge_graph_status')).status, 403);

// ---- Browser: never.
const browserDenied = await browserGet(new Request(`${origin}/api/internal-browser`, { headers: { 'x-cortex-browser-capability': level1.capability } }));
assert.equal(browserDenied.status, 403, 'a subagent cannot use the Cortex browser');
const liveChildSpec = cortexMcpSpawnSpec({
  origin, surface: 'cortex', sessionId: 'child-level-1', approvalTurnId: 'child-level-1',
  workspaceRoot: '/tmp/subagent-project', browserWorkspaceOwner: 'session:codex:child-level-1',
  subagent: { level: 1, canDelegate: true },
});
assert.ok(liveChildSpec);
const liveChildEnv = JSON.parse(fs.readFileSync(liveChildSpec.handoffPath, 'utf8')).env as Record<string, string>;
const liveChildDenied = await browserGet(new Request(`${origin}/api/internal-browser`, {
  headers: { 'x-cortex-browser-capability': liveChildEnv.CORTEX_BROWSER_CAPABILITY },
}));
assert.equal(liveChildDenied.status, 403, 'a child cannot bypass its MCP catalogue through the fixed Browser route');

// ---- Nested delegation: owner is the subagent, approval appears on the parent, depth and budget are enforced.
__setSessionDelegationRunnerForTest(async (input) => ({ slug: 'project', sessionId: `grandchild-${input.id}`, reply: `done-${input.id}` }));
const start = delegation('child-level-1', level1.capability, 'session_delegate_start', {
  clientRequestId: 'nested-request-0001', tasks: [{ id: 'sub-a', provider: 'antigravity', prompt: 'look into A', access: 'read' }],
});
const approvalDeadline = Date.now() + 2000;
while (!rootEvents.some((event) => event?.type === 'approval')) { assert.ok(Date.now() < approvalDeadline, 'the approval card did not reach the parent turn'); await sleep(5); }
const card = rootEvents.find((event) => event?.type === 'approval');
assert.match(card.title, /^\[subagent level 1\] Run 1 delegated task\?$/, 'the card says it comes from a subagent');
assert.equal(card.command, 'cortex.session_delegate_start');
resolvePending(card.id, 'allow');
const started = await (await start).json() as any;
assert.equal(started.ok, true);
const batchId = started.batch.id as string;
let finished: any;
for (let i = 0; i < 100; i += 1) {
  finished = await (await delegation('child-level-1', level1.capability, 'session_delegate_wait', { batchId, waitMs: 100 })).json();
  if (finished.batch.state === 'succeeded') break;
}
assert.equal(finished.batch.state, 'succeeded');
const read = await (await delegation('child-level-1', level1.capability, 'session_delegate_read', { batchId })).json() as any;
assert.equal(read.batch.tasks[0].answer, 'done-sub-a');

const level2 = startChild('child-level-2', DELEGATION_LIMITS.maxDepth);
const tooDeep = await delegation('child-level-2', level2.capability, 'session_delegate_start', {
  clientRequestId: 'deep-request-0001', tasks: [{ id: 'x', provider: 'codex', prompt: 'go deeper', access: 'read' }],
});
assert.equal(tooDeep.status, 403);
assert.equal((await tooDeep.json() as any).code, 'delegation_depth_exceeded', 'the last level cannot delegate');
const otherChild = startChild('child-level-1b', 1);
const foreign = await delegation('child-level-1b', otherChild.capability, 'session_delegate_read', { batchId });
assert.equal(foreign.status, 404, 'one subagent cannot read another subagent\'s receipts');
assert.equal((await delegation('child-level-1', mintInternalBrowserCapability(rootSession, origin), 'session_delegate_read', { batchId })).status, 403);
level1.stop();
assert.equal((await delegation('child-level-1', level1.capability, 'session_delegate_read', { batchId })).status, 403, 'a finished subagent loses its authority');
level2.stop(); otherChild.stop();

// ---- Spawn spec: the subagent MCP is restricted by construction.
const parentSpec = cortexMcpSpawnSpec({ origin, surface: 'cortex', sessionId: rootSession, approvalTurnId: rootTurn, workspaceRoot: '/tmp/p', chromeDevToolsTarget: 'cortex' });
const childSpec = cortexMcpSpawnSpec({ origin, surface: 'cortex', sessionId: 'child-spec', approvalTurnId: 'child-spec', workspaceRoot: '/tmp/p', chromeDevToolsTarget: 'cortex', subagent: { level: 1, canDelegate: true } });
const lastLevelSpec = cortexMcpSpawnSpec({ origin, surface: 'cortex', sessionId: 'leaf-spec', approvalTurnId: 'leaf-spec', subagent: { level: DELEGATION_LIMITS.maxDepth, canDelegate: false } });
if (parentSpec && childSpec && lastLevelSpec) {
  const env = (spec: typeof childSpec) => JSON.parse(fs.readFileSync(path.join(path.dirname(spec.args.at(-1)!), 'capability.json'), 'utf8')).env as Record<string, string>;
  assert.equal(env(parentSpec).CORTEX_SUBAGENT_LEVEL, undefined);
  assert.equal(env(childSpec).CORTEX_SUBAGENT_LEVEL, '1'); assert.equal(env(childSpec).CORTEX_SUBAGENT_CAN_DELEGATE, '1');
  assert.equal(env(childSpec).CORTEX_BROWSER_AGENT_ACTIONS, '[]', 'no browser actions');
  assert.equal(env(childSpec).CORTEX_BROWSER_DEVTOOLS_ENABLED, undefined, 'no DevTools');
  assert.equal(env(lastLevelSpec).CORTEX_SUBAGENT_CAN_DELEGATE, '0');
}

// ---- The real MCP server exposes only the allowlist.
async function listedTools(extraEnv: Record<string, string>) {
  const client = new Client({ name: 'subagent-verifier', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['scripts/cortex-mcp/server.mjs'],
    env: { ...process.env as Record<string, string>, CORTEX_CAPABILITY_ORIGIN: 'http://127.0.0.1:3199', CORTEX_CAPABILITY: 'fixture-capability',
      CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: 'fixture-turn', CORTEX_BROWSER_AGENT_ACTIONS: '["navigate","click"]', CORTEX_LOCAL_LLM_AGENT_ENABLED: '1', ...extraEnv },
    stderr: 'pipe',
  }));
  try {
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
    let called = '';
    try { await client.callTool({ name: 'session_rename', arguments: { name: 'x' } }); called = 'allowed'; } catch (error) { called = String((error as Error).message); }
    let browser = '';
    try { await client.callTool({ name: 'browser_navigate', arguments: { url: 'https://example.com' } }); browser = 'allowed'; } catch (error) { browser = String((error as Error).message); }
    return { names, called, browser };
  } finally { await client.close(); }
}
const full = await listedTools({});
assert.ok(full.names.includes('session_rename') && full.names.includes('session_delegate_start'), 'the parent MCP keeps every tool');
const leaf = await listedTools({ CORTEX_SUBAGENT_LEVEL: '2', CORTEX_SUBAGENT_CAN_DELEGATE: '0' });
const middle = await listedTools({ CORTEX_SUBAGENT_LEVEL: '1', CORTEX_SUBAGENT_CAN_DELEGATE: '1' });
const allowed = ['brain_list', 'brain_read', 'brain_avatar_get', 'brain_selection_get', 'brain_preferences_get', 'brain_build_status', 'capability_snapshot', 'knowledge_search', 'knowledge_neighbors', 'knowledge_graph_status', 'usage_summary', 'usage_sessions', 'quota_status', 'provider_cli_status', 'tooling_inventory', 'folder_list', 'cortex_update_status', 'council_preview'];
assert.deepEqual(leaf.names, [...allowed].sort(), 'a last-level subagent sees only read tools');
assert.deepEqual(middle.names, [...allowed, 'session_delegate_start', 'session_delegate_wait', 'session_delegate_read', 'session_delegate_cancel'].sort(), 'a middle subagent may also delegate');
assert.ok(!leaf.names.some((name) => /^(browser_|session_(rename|pin|move|draft|handoff|usage)|council_(run|cancel)|provider_cli_update)/.test(name)), 'nothing that mutates or browses');
assert.match(leaf.called, /not available to a delegated subagent/, 'a call outside the allowlist is refused by the server itself');
assert.match(leaf.browser, /not available to a delegated subagent|not found|Unknown|Method/i, 'browser tools are unreachable');

unregisterApprovalTurn(rootTurn); unregisterActiveTurn(rootTurn);
__resetSessionDelegationForTest(); __resetDelegatedChildrenForTest();
__setReceiptDirectoryForTest(undefined);
fs.rmSync(receiptDir, { recursive: true, force: true });
console.log('subagent Cortex access verification passed');

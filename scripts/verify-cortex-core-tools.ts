import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
// @ts-expect-error bun:test is available in the isolated verifier runtime.
import { mock } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { registerApprovalTurn, resolvePending, unregisterApprovalTurn } from '../lib/approval-registry';
import { __setReceiptDirectoryForTest } from '../lib/child-turn/receipts';
import { __simulateCouncilRestartForTest } from '../lib/cortex-tools/council';
import { validateCortexTool } from '../lib/cortex-tools/contract';
import { REALTIME_APPROVAL_TURN_PREFIX } from '../lib/cortex-turn-authority';
import { cortexMcpSpawnSpec } from '../lib/cortex-mcp';
import { internalBrowserCapabilitySessionId, internalBrowserCapabilityWorkspaceOwner, mintInternalBrowserCapability } from '../lib/internal-browser-capability';
import { registerActiveTurn, requestActiveTurnStop, unregisterActiveTurn } from '../lib/turn-control-registry';

const councilReceiptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-council-receipts-'));
__setReceiptDirectoryForTest(councilReceiptDir);
const graphStatus = { builtAt: 123, vaultDir: '/private/vault', stats: { docs: 2, docsByKind: { conversation: 2 }, entities: 2, entitiesByType: { feature: 2 }, edges: 1 } };
const graphView = { nodes: [{ id: 'feature:cortex', name: 'Cortex', type: 'feature', mentions: 4 }], edges: [] };
const graphSearch = { query: 'Cortex', primary: { id: 'feature:cortex', name: 'Cortex' }, matches: [{ id: 'feature:cortex', name: 'Cortex', type: 'feature', mentions: 4, score: 102 }] };
const usageRow = { project: '/project', projectLabel: 'project', provider: 'codex', model: 'gpt-6-sol', tokens: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, total: 3 }, costUsd: 0.1, unpricedTokens: 0, sessions: 1, percentOfTotal: 100 };
const sessionRow = { id: 'codex:session', title: 'Session', ...usageRow, day: '2026-10-15', events: 1 };
const cliOperations = new Map<string, any>();
let cliSequence = 0;
let sessionName: string | null = null;
let projectName: string | null = null;
let pins: Array<{ slug: string; sessionId: string }> = [];
const draftCalls: any[] = [];

mock.module('../lib/knowledge-graph', () => ({
  search: (query: string) => ({ ...graphSearch, query }),
  getGraphStatus: () => graphStatus,
  getGraphView: ({ focus }: { focus?: string }) => focus === 'feature:cortex' ? graphView : { nodes: [], edges: [] },
}));
mock.module('../lib/usage', () => ({
  getUsageScanState: () => ({ index: { scannedAt: '2026-10-15T00:00:00Z', files: {} }, scanning: { pct: 50, processed: 1, total: 2 } }),
  buildUsageSummary: () => ({ range: { from: '2026-10-01', to: '2026-10-15' }, totals: { costUsd: 0.1, unpricedTokens: 0, tokens: usageRow.tokens, sessions: 1, projects: 1 }, rows: [usageRow], series: [{ key: 'codex', label: 'Codex', provider: 'codex', points: [{ private: true }], costUsd: 0.1, unpricedTokens: 0, tokens: usageRow.tokens }] }),
  buildUsageSessionRows: () => [sessionRow],
  buildUsageQuota: async (_index: unknown, { provider }: { provider: string }) => ({ [provider]: { asOf: '2026-10-15T00:00:00Z', stale: false, source: 'live', primary: { usedPercent: 20 } } }),
}));
mock.module('../lib/cli-update-manager', () => ({
  CliUpdateRequestError: class CliUpdateRequestError extends Error { constructor(message: string, readonly status: number, readonly code: string) { super(message); } },
  getCliUpdateOverview: async () => ({ providers: [{ provider: 'codex', label: 'Codex', installed: true, path: '/managed/codex', provenance: 'managed', currentVersion: '1.0.0', latestVersion: '1.1.0', updateAvailable: true, updateSupported: true, lastChecked: 1 }] }),
  getInstalledCliInfo: async (provider: string) => ({ provider, label: provider === 'codex' ? 'Codex' : provider, installed: provider !== 'kimi', path: provider === 'kimi' ? null : `/managed/${provider}`, provenance: 'managed', currentVersion: provider === 'kimi' ? null : '1.0.0', latestVersion: '1.1.0', updateAvailable: true, updateSupported: true, lastChecked: 1 }),
  startCliUpdate: async (provider: string, action: string) => {
    const id = `cli-job-${++cliSequence}`;
    const operation = { id, provider, action, state: provider === 'kimi' ? 'running' : provider === 'grok' ? 'error' : 'success', progress: provider === 'grok' ? 55 : provider === 'kimi' ? 20 : 100, phase: provider === 'grok' ? 'Failed' : provider === 'kimi' ? 'Running vendor updater' : 'Up to date', output: [], error: provider === 'grok' ? 'PRIVATE_VENDOR_OUTPUT' : null, startedAt: Date.now(), finishedAt: provider === 'kimi' ? null : Date.now() };
    cliOperations.set(id, operation); return operation;
  },
  getCliUpdateOperation: (id: string) => cliOperations.get(id) || null,
  cancelCliUpdate: (id: string) => {
    const operation = cliOperations.get(id); if (!operation) return null;
    operation.state = 'cancelled'; operation.phase = 'Cancelled'; operation.finishedAt = Date.now(); return { ...operation };
  },
}));
mock.module('../lib/display-names', () => ({
  normalizeDisplayName: (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null,
  setProjectDisplayName: (_provider: string, _slug: string, value: unknown) => (projectName = typeof value === 'string' && value.trim() ? value.trim() : null),
  readProviderDisplayNames: () => ({ projects: projectName ? { project: projectName } : {}, sessions: {} }),
}));
mock.module('../lib/engines', () => ({ getEngine: () => ({ readSession: () => ({ messages: [] }) }) }));
mock.module('../lib/session-catalog/service', () => ({
  sessionCatalogHomeIdentity: () => 'home',
  bestEffortRefreshSessionCatalogAfterMutation: async () => ({ rows: [{ slug: 'project', sessionId: 'session', title: sessionName, projectLabel: projectName }] }),
}));
mock.module('../lib/session-rename', () => ({ renameSession: async ({ name }: { name: string | null }) => { sessionName = name; } }));
mock.module('../lib/session-rename-capabilities', () => ({ SESSION_RENAME_CAN_RESET: { claude: true, codex: false, meta: false, local: true, antigravity: true, grok: true, kimi: true } }));
mock.module('../lib/session-rename-guard', () => ({ assertSessionCanRename: () => {}, sessionRenameResetError: () => Object.assign(new Error('cannot reset'), { status: 400 }) }));
mock.module('../lib/session-pins', () => ({
  setSessionPinned: (_provider: string, slug: string, sessionId: string, pinned: boolean) => {
    pins = pins.filter((item) => item.slug !== slug || item.sessionId !== sessionId);
    if (pinned) pins.push({ slug, sessionId });
    return pins;
  },
  readSessionPins: () => pins,
  moveSessionPin: () => pins,
  pruneSessionPins: () => {},
}));
mock.module('../lib/session-transcripts/response-cache', () => ({ sessionResponseIdentity: () => 'identity', sessionResponseCache: () => ({ invalidate: () => {} }) }));
mock.module('../lib/session-open/bridge', () => ({
  SessionOpenBridgeError: class SessionOpenBridgeError extends Error { constructor(readonly code: string, message: string, readonly status = 503) { super(message); } },
  requestSessionDraftOpen: async (target: unknown) => { draftCalls.push(target); return { accepted: true, surface: 'workspace' }; },
}));
mock.module('../lib/mcp', () => ({
  listMcpServers: async (provider: string) => [{ name: 'sentry', transport: 'stdio', command: 'server --token PRIVATE_TOKEN', url: 'https://example.invalid?token=PRIVATE_TOKEN', status: 'connected', provider, removable: true }],
  listPlugins: async (provider: string) => [{ id: 'sentry@example', name: 'Sentry', marketplace: 'example', version: '1.0.0', description: 'Errors', installed: true, enabled: true, provider }],
}));
mock.module('../lib/skills', () => ({
  listSkills: (provider: string) => [{ name: 'ponytail', description: 'Small changes', source: 'user', provider, path: '/private/skill/path' }],
}));
mock.module('../lib/cortex-skills/registry', () => ({
  listCortexSkills: () => [{ name: 'app-guide', description: 'Installed app guide', app: 'fixture-app', path: '/private/app/path' }],
}));
const councilRoster = { members: [{ id: 'member-codex', provider: 'codex', model: 'gpt-6-sol' }], chairman: { id: 'member-codex', provider: 'codex', model: 'gpt-6-sol' } };
const rosterCalls: Array<{ selection: unknown; options: any }> = [];
mock.module('../lib/council/config', () => ({ resolveCouncilRoster: async (selection: unknown, options: unknown) => { rosterCalls.push({ selection, options }); return councilRoster; } }));
mock.module('../lib/council/run', () => ({
  cleanupCouncilSessions: () => {},
  runFullCouncil: async (query: string, _roster: unknown, ctx: any) => {
    if (query === 'hold') await new Promise((_resolve, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    if (query === 'fail') throw new Error('PRIVATE_COUNCIL_FAILURE');
    const stage1 = [{ memberId: 'member-codex', provider: 'codex', model: 'gpt-6-sol', response: `answer:${query}` }];
    const stage2 = [{ memberId: 'member-codex', provider: 'codex', model: 'gpt-6-sol', ranking: 'Response A', parsedRanking: ['Response A'] }];
    const metadata = { labelToMemberId: { 'Response A': 'member-codex' }, aggregateRankings: [{ memberId: 'member-codex', provider: 'codex', model: 'gpt-6-sol', averageRank: 1, rankingsCount: 1 }] };
    const stage3 = { memberId: 'member-codex', provider: 'codex', model: 'gpt-6-sol', response: `final:${query}` };
    ctx.emit({ type: 'stage1_done', result: stage1[0] }); ctx.emit({ type: 'stage2_done', results: stage2, metadata }); ctx.emit({ type: 'stage3_done', result: stage3 });
    return { stage1, stage2, stage3, metadata };
  },
}));
mock.module('../lib/app-updater', () => ({
  checkForUpdate: async () => ({ current: 'cortex-v1.0.0', latest: 'cortex-v1.1.0', updateAvailable: true }),
  getUpdateStatus: () => ({ state: 'idle', progress: 0, phase: 'Idle', error: null, log: ['PRIVATE_LOG'], logPath: '/private/update.log' }),
}));

const { POST } = await import('../app/api/cortex-tools/route');
const { CORE_TOOL_NAMES } = await import('../scripts/cortex-mcp/core-tools.mjs');
const origin = 'http://localhost:3100';
const turnId = 'core-tools-turn';
const sessionId = 'core-tools-session';
const approvals: any[] = [];
const turnEvents: any[] = [];
registerApprovalTurn({ turnId, sessionId, handoffWindow: true, send: (event) => {
  turnEvents.push(event);
  if ((event as any)?.type === 'approval') approvals.push(event);
} });
registerActiveTurn({ turnId, provider: 'codex', slug: 'project', sessionId });
const capability = mintInternalBrowserCapability(sessionId, origin);

async function routeCall(tool: string, args: Record<string, unknown> = {}, cap = capability, turn = turnId) {
  return POST(new Request(`${origin}/api/cortex-tools`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': cap, 'X-Cortex-Turn-Id': turn },
    body: JSON.stringify({ tool, arguments: args }),
  }));
}

let client: Client | null = null;
let server: http.Server | null = null;
try {
  const realSpec = cortexMcpSpawnSpec({
    origin, surface: 'cortex', sessionId, approvalTurnId: turnId,
    browserWorkspaceOwner: `session:codex:${sessionId}`,
  });
  assert.ok(realSpec);
  const handed = JSON.parse(fs.readFileSync(realSpec.handoffPath, 'utf8')).env as Record<string, string>;
  const realCapability = handed.CORTEX_CAPABILITY;
  assert.equal(internalBrowserCapabilitySessionId(realCapability, origin), sessionId);
  assert.equal(internalBrowserCapabilityWorkspaceOwner(realCapability, origin), `session:codex:${sessionId}`);
  assert.equal((await routeCall('knowledge_graph_status', {}, realCapability)).status, 200,
    'real spawn capability must authorize the real Cortex core route');
  assert.throws(() => validateCortexTool({ tool: 'knowledge_search', arguments: { query: '' } }));
  assert.throws(() => validateCortexTool({ tool: 'usage_summary', arguments: { from: '2026-02-30' } }));
  assert.throws(() => validateCortexTool({ tool: 'quota_status', arguments: { provider: 'meta' } }));
  assert.doesNotThrow(() => validateCortexTool({ tool: 'session_rename', arguments: { name: 'Current chat' } }));
  assert.throws(() => validateCortexTool({ tool: 'session_rename', arguments: { provider: 'codex', name: 'Partial' } }));
  assert.equal((await routeCall('knowledge_search', { query: 'Cortex' }, mintInternalBrowserCapability('other', origin))).status, 403);

  const search = await (await routeCall('knowledge_search', { query: 'Cortex' })).json() as any;
  assert.equal(search.ok, true); assert.equal(search.primary.id, 'feature:cortex');
  const neighbors = await (await routeCall('knowledge_neighbors', { entityId: 'feature:cortex' })).json() as any;
  assert.equal(neighbors.nodes[0].id, 'feature:cortex');
  assert.equal((await routeCall('knowledge_neighbors', { entityId: 'missing' })).status, 404);
  const status = await (await routeCall('knowledge_graph_status')).json() as any;
  assert.deepEqual(status.stats, graphStatus.stats); assert.equal(status.vaultDir, undefined, 'private vault path stays out of status');
  const summary = await (await routeCall('usage_summary', { groupBy: 'provider', limit: 1 })).json() as any;
  assert.equal(summary.ok, true, JSON.stringify(summary));
  assert.equal(summary.rows.length, 1); assert.equal(summary.series[0].points, undefined, 'chart points stay out of bounded MCP summary');
  const sessions = await (await routeCall('usage_sessions', { provider: 'codex', offset: 0, limit: 1 })).json() as any;
  assert.equal(sessions.rows[0].id, 'codex:session'); assert.equal(sessions.total, 1);
  const quota = await (await routeCall('quota_status', { provider: 'codex' })).json() as any;
  assert.equal(quota.codex.primary.usedPercent, 20);
  const cliStatus = await (await routeCall('provider_cli_status', { provider: 'codex', refresh: true })).json() as any;
  assert.equal(cliStatus.providers[0].currentVersion, '1.0.0');

  async function approveUpdate(provider: string, action: 'install' | 'update') {
    const queued = await (await routeCall('provider_cli_update', { provider, action })).json() as any;
    const deadline = Date.now() + 1000;
    while (!approvals.length || approvals.at(-1).command !== `cortex.provider_cli_update ${provider} ${action}`) {
      assert.ok(Date.now() < deadline, 'CLI update approval did not appear');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    resolvePending(approvals.at(-1).id, 'allow');
    return queued.operation.id as string;
  }
  const updateId = await approveUpdate('codex', 'update');
  const update = await (await routeCall('provider_cli_operation_status', { operationId: updateId, waitMs: 1000 })).json() as any;
  assert.equal(update.operation.state, 'succeeded');
  const failedId = await approveUpdate('grok', 'update');
  const failed = await (await routeCall('provider_cli_operation_status', { operationId: failedId, waitMs: 1000 })).json() as any;
  assert.equal(failed.operation.state, 'failed'); assert.equal(failed.operation.diagnosticContext.target.feature, 'cli-update');
  assert.ok(!JSON.stringify(failed).includes('PRIVATE_VENDOR_OUTPUT'), 'vendor output stays out of tool diagnostics');
  const cancelId = await approveUpdate('kimi', 'install');
  let running: any;
  const runningDeadline = Date.now() + 1000;
  do {
    running = await (await routeCall('provider_cli_operation_status', { operationId: cancelId })).json();
    if (running.operation.state === 'running') break;
    assert.ok(Date.now() < runningDeadline, 'CLI update did not start');
    await new Promise((resolve) => setTimeout(resolve, 5));
  } while (true);
  const cancelled = await (await routeCall('provider_cli_update_cancel', { operationId: cancelId })).json() as any;
  assert.equal(cancelled.operation.state, 'cancelled');

  // A realtime voice call: the MCP carries the call's approval id while the
  // delegated executor turn runs under its own id for the same session.
  {
    const voiceSession = 'core-tools-voice';
    const voiceCap = mintInternalBrowserCapability(voiceSession, origin);
    const callTurn = `${REALTIME_APPROVAL_TURN_PREFIX}${voiceSession}:call-1`;
    const voiceApprovals: any[] = [];
    const voiceCall = (tool: string, args: Record<string, unknown> = {}) => routeCall(tool, args, voiceCap, callTurn);
    registerApprovalTurn({ turnId: callTurn, sessionId: voiceSession, send: (event) => { if ((event as any)?.type === 'approval') voiceApprovals.push(event); } });
    try {
      assert.equal((await voiceCall('knowledge_search', { query: 'Cortex' })).status, 403, 'an idle call has no executor turn');
      registerActiveTurn({ turnId: 'core-tools-voice-turn', provider: 'codex', sessionId: voiceSession });
      assert.equal((await voiceCall('knowledge_search', { query: 'Cortex' })).status, 200, 'the running voice executor turn authorizes the call id');
      assert.equal((await voiceCall('session_rename', { name: 'Voice current' })).status, 409, 'an indirect voice approval id cannot guess the executor session identity');
      const queued = await (await voiceCall('provider_cli_update', { provider: 'codex', action: 'update' })).json() as any;
      assert.equal(queued.ok, true, JSON.stringify(queued));
      const deadline = Date.now() + 1000;
      while (!voiceApprovals.length) {
        assert.ok(Date.now() < deadline, 'voice CLI update approval did not reach the call');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      resolvePending(voiceApprovals.at(-1).id, 'allow');
      const voiceUpdate = await (await voiceCall('provider_cli_operation_status', { operationId: queued.operation.id, waitMs: 1000 })).json() as any;
      assert.equal(voiceUpdate.operation.state, 'succeeded');
      requestActiveTurnStop('core-tools-voice-turn');
      assert.equal((await voiceCall('knowledge_search', { query: 'Cortex' })).status, 403, 'Stop revokes the call id');
      unregisterActiveTurn('core-tools-voice-turn');
    } finally {
      unregisterActiveTurn('core-tools-voice-turn');
      unregisterApprovalTurn(callTurn);
    }
    assert.equal((await voiceCall('knowledge_search', { query: 'Cortex' })).status, 403, 'an ended call has no authority');
  }
  const currentRename = await (await routeCall('session_rename', { name: 'Current chat' })).json() as any;
  assert.equal(currentRename.queued, true);
  assert.deepEqual(turnEvents.at(-1), { type: 'session_rename_request', id: turnId, name: 'Current chat' });
  assert.equal((await routeCall('session_rename', { name: '' })).status, 400, 'current-session reset keeps the provider reset policy');
  const exactCurrentRename = await (await routeCall('session_rename', {
    provider: 'codex', slug: 'project', conversationId: sessionId, name: 'Exact current chat',
  })).json() as any;
  assert.equal(exactCurrentRename.queued, true);
  assert.deepEqual(turnEvents.at(-1), { type: 'session_rename_request', id: turnId, name: 'Exact current chat' });
  {
    // The queued current-chat rename is applied by the turn's route once the turn ends.
    const { settleQueuedSessionRename, queuedSessionRenameEvent } = await import('../lib/session-rename-queue');
    const settled = await settleQueuedSessionRename(turnId, { provider: 'codex', slug: 'project', sessionId: 'session' });
    assert.equal(settled?.ok, true, 'the latest queued name is applied');
    assert.equal(sessionName, 'Exact current chat');
    assert.equal(queuedSessionRenameEvent(settled!).type, 'session_rename_applied');
    assert.equal(await settleQueuedSessionRename(turnId, { provider: 'codex', slug: 'project', sessionId: 'session' }), null, 'a settled request is consumed');

    // No Cortex window on the stream (voice, popup, switched view): still queued, still applied.
    const windowlessTurn = 'core-tools-windowless-turn';
    const windowlessEvents: unknown[] = [];
    registerApprovalTurn({ turnId: windowlessTurn, sessionId, handoffWindow: false, send: (event) => { windowlessEvents.push(event); } });
    registerActiveTurn({ turnId: windowlessTurn, provider: 'codex', slug: 'project', sessionId });
    try {
      const windowless = await (await routeCall('session_rename', { name: 'Windowless chat' }, capability, windowlessTurn)).json() as any;
      assert.equal(windowless.queued, true, JSON.stringify(windowless));
      assert.equal(windowlessEvents.length, 0, 'no window receives the early title');
    } finally {
      unregisterActiveTurn(windowlessTurn);
      unregisterApprovalTurn(windowlessTurn);
    }
    const windowlessSettled = await settleQueuedSessionRename(windowlessTurn, { provider: 'codex', slug: 'project', sessionId: 'session' });
    assert.equal(windowlessSettled?.ok, true);
    assert.equal(sessionName, 'Windowless chat');
    const orphan = 'core-tools-orphan-turn';
    const { queueSessionRenameForTurn } = await import('../lib/session-rename-queue');
    queueSessionRenameForTurn(orphan, 'Never created');
    const orphanSettled = await settleQueuedSessionRename(orphan, null);
    assert.equal(orphanSettled?.ok, false, 'a turn that never created its session reports failure');
    assert.equal(queuedSessionRenameEvent(orphanSettled!).type, 'session_rename_failed');
  }
  const renamed = await (await routeCall('session_rename', { provider: 'local', slug: 'project', conversationId: 'session', name: 'Focused work' })).json() as any;
  assert.equal(renamed.ok, true, JSON.stringify(renamed));
  assert.equal(renamed.title, 'Focused work'); assert.equal(sessionName, 'Focused work');
  const pinned = await (await routeCall('session_pin', { provider: 'local', slug: 'project', conversationId: 'session', pinned: true })).json() as any;
  assert.equal(pinned.pinned, true); assert.deepEqual(pins, [{ slug: 'project', sessionId: 'session' }]);
  const project = await (await routeCall('project_rename', { provider: 'local', slug: 'project', name: 'Cortex Project' })).json() as any;
  assert.equal(project.label, 'Cortex Project'); assert.equal(projectName, 'Cortex Project');
  const draft = await (await routeCall('session_draft_open', { provider: 'codex', cwd: process.cwd() })).json() as any;
  assert.equal(draft.state, 'accepted'); assert.equal(draft.surface, 'workspace');
  assert.deepEqual(draftCalls.at(-1), { provider: 'codex', draft: true, cwd: process.cwd(), surface: 'workspace' });
  assert.equal((await routeCall('session_draft_open', { provider: 'codex', cwd: '/definitely/missing/cortex-draft' })).status, 404);
  const inventory = await (await routeCall('tooling_inventory', { provider: 'codex', refresh: true })).json() as any;
  assert.equal(inventory.mcpServers.items[0].name, 'sentry');
  assert.equal(inventory.plugins.items[0].installed, true);
  assert.equal(inventory.skills.items[0].name, 'ponytail');
  assert.equal(inventory.appGuides.items[0].app, 'fixture-app');
  assert.ok(!JSON.stringify(inventory).includes('PRIVATE_'), 'tool inventory must omit command, URL, and local paths');
  const councilPreview = await (await routeCall('council_preview', { members: [{ provider: 'codex' }], chairman: 'codex' })).json() as any;
  assert.equal(councilPreview.members[0].provider, 'codex');
  assert.equal(rosterCalls.at(-1)?.options?.sessionProvider, 'codex', 'the asking turn\'s provider reaches roster resolution so it chairs by default');
  async function approveCouncil(query: string) {
    const queued = await (await routeCall('council_run', { query, members: [{ provider: 'codex' }], chairman: 'codex' })).json() as any;
    const deadline = Date.now() + 1000;
    while (!approvals.length || approvals.at(-1).command !== 'cortex.council_run') {
      assert.ok(Date.now() < deadline, 'Council approval did not appear');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    resolvePending(approvals.at(-1).id, 'allow');
    return queued.operation.id as string;
  }
  const councilId = await approveCouncil('compare approaches');
  const council = await (await routeCall('council_operation_status', { operationId: councilId, waitMs: 1000 })).json() as any;
  assert.equal(council.operation.state, 'succeeded'); assert.equal(council.operation.result.stage3.response, 'final:compare approaches');
  assert.equal(rosterCalls.at(-1)?.options?.sessionProvider, 'codex', 'council_run chairs on the asking turn\'s provider');
  assert.equal(council.operation.question, 'compare approaches');
  assert.equal(council.ui.uri, `ui://cortex/council/${councilId}`, 'a succeeded run carries its Council page');
  assert.match(council.ui.html, /<pre class="mermaid">flowchart LR/);
  assert.match(council.ui.html, /Chairman&lt;br\/&gt;Codex&lt;br\/&gt;gpt-6-sol/);
  assert.match(council.ui.html, /Member answers<\/h2>/, 'the page shows the Council page stages');
  assert.ok(!council.ui.html.includes('final:compare approaches'), 'the synthesis stays in the chat reply, not the page');
  const failedCouncilId = await approveCouncil('fail');
  const failedCouncil = await (await routeCall('council_operation_status', { operationId: failedCouncilId, waitMs: 1000 })).json() as any;
  assert.equal(failedCouncil.operation.state, 'failed'); assert.equal(failedCouncil.operation.diagnosticContext.target.feature, 'council-run');
  assert.ok(!JSON.stringify(failedCouncil).includes('PRIVATE_COUNCIL_FAILURE'));
  assert.equal(failedCouncil.ui, undefined, 'only a succeeded run gets a diagram page');
  const heldCouncilId = await approveCouncil('hold');
  let held: any;
  const heldDeadline = Date.now() + 1000;
  do {
    held = await (await routeCall('council_operation_status', { operationId: heldCouncilId })).json();
    if (held.operation.state === 'running') break;
    assert.ok(Date.now() < heldDeadline, 'Council did not start');
    await new Promise((resolve) => setTimeout(resolve, 5));
  } while (true);
  assert.match(held.message, /Keep your turn open.*waitMs 25000/, 'a pending run tells the agent to keep polling');
  const stoppedCouncil = await (await routeCall('council_cancel', { operationId: heldCouncilId })).json() as any;
  assert.equal(stoppedCouncil.operation.state, 'cancelled');
  // clientRequestId: a replay returns the same run (even while it is the busy one), changed arguments conflict.
  const approvalsBefore = approvals.length;
  const idemArgs = { query: 'idempotent', members: [{ provider: 'codex' }], chairman: 'codex', clientRequestId: 'council-request-0001' };
  const firstRun = await (await routeCall('council_run', idemArgs)).json() as any;
  const replayRun = await (await routeCall('council_run', idemArgs)).json() as any;
  assert.equal(replayRun.operation.id, firstRun.operation.id);
  assert.equal(replayRun.reused, true);
  assert.match(firstRun.message, /Keep your turn open/, 'queueing tells the agent not to end its turn');
  assert.equal(approvals.length - approvalsBefore <= 1, true, 'a replay never asks for a second approval');
  assert.equal((await routeCall('council_run', { ...idemArgs, query: 'something else' })).status, 409);
  assert.equal((await routeCall('council_run', { ...idemArgs, members: [{ provider: 'codex', model: 'other' }] })).status, 409);
  assert.equal((await routeCall('council_run', { ...idemArgs, clientRequestId: 'short' })).status, 400);
  assert.ok(!JSON.stringify(replayRun).includes('council-request-0001'), 'the request id is not echoed back');
  const idemDeadline = Date.now() + 1000;
  while (approvals.length === approvalsBefore) {
    assert.ok(Date.now() < idemDeadline, 'idempotent Council approval did not appear');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  resolvePending(approvals.at(-1).id, 'allow');
  const idemDone = await (await routeCall('council_operation_status', { operationId: firstRun.operation.id, waitMs: 1000 })).json() as any;
  assert.equal(idemDone.operation.state, 'succeeded');
  assert.equal(idemDone.message, undefined, 'a finished run has nothing left to poll for');
  const afterDone = await (await routeCall('council_run', idemArgs)).json() as any;
  assert.equal(afterDone.operation.id, firstRun.operation.id, 'a finished run is still returned for the same request id');
  // Receipts survive a restart; a run that was in flight is failed (host_restarted), never revived or succeeded.
  const inflightId = await approveCouncil('hold');
  for (let i = 0; i < 200; i += 1) {
    const state = (await (await routeCall('council_operation_status', { operationId: inflightId })).json() as any).operation.state;
    if (state === 'running') break;
    assert.ok(i < 199, 'in-flight Council run did not start');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  __simulateCouncilRestartForTest();
  assert.ok(fs.existsSync(path.join(councilReceiptDir, 'council-operations.json')), 'Council receipts are written to disk');
  const restoredDone = await (await routeCall('council_operation_status', { operationId: councilId })).json() as any;
  assert.equal(restoredDone.operation.state, 'succeeded'); assert.equal(restoredDone.operation.result.stage3.response, 'final:compare approaches');
  assert.equal((await (await routeCall('council_operation_status', { operationId: failedCouncilId })).json() as any).operation.state, 'failed');
  assert.equal((await (await routeCall('council_operation_status', { operationId: heldCouncilId })).json() as any).operation.state, 'cancelled');
  const restoredInflight = await (await routeCall('council_operation_status', { operationId: inflightId })).json() as any;
  assert.equal(restoredInflight.operation.state, 'failed'); assert.equal(restoredInflight.operation.code, 'host_restarted');
  assert.equal(restoredInflight.operation.diagnosticContext.target.feature, 'council-run');
  const replayAfterRestart = await (await routeCall('council_run', idemArgs)).json() as any;
  assert.equal(replayAfterRestart.reused, true, 'the same clientRequestId is answered from the receipt after a restart');
  assert.equal(replayAfterRestart.operation.id, firstRun.operation.id);
  assert.ok(!JSON.stringify(replayAfterRestart).includes('council-request-0001'), 'a restored receipt still does not echo the request id');
  const appUpdate = await (await routeCall('cortex_update_status')).json() as any;
  assert.equal(appUpdate.updateAvailable, true); assert.equal(appUpdate.status.state, 'idle');
  assert.ok(!JSON.stringify(appUpdate).includes('PRIVATE_'), 'updater logs and paths stay out of tool status');

  const seen: Array<{ url: string; body: any }> = [];
  server = http.createServer(async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    seen.push({ url: req.url || '', body });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, tool: body.tool, arguments: body.arguments,
      ...(body.tool === 'council_operation_status' ? { ui: { uri: 'ui://cortex/council/fixture', html: '<html>fixture</html>' } } : {}) }));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const fixtureOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = new Client({ name: 'core-tools-verifier', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['scripts/cortex-mcp/server.mjs'],
    env: {
      ...process.env as Record<string, string>,
      CORTEX_CAPABILITY_ORIGIN: fixtureOrigin,
      CORTEX_CAPABILITY: 'fixture-capability',
      CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: 'fixture-turn',
      CORTEX_BROWSER_AGENT_ACTIONS: '[]',
      CORTEX_LOCAL_LLM_AGENT_ENABLED: '0',
    },
    stderr: 'pipe',
  }));
  const listed = await client.listTools();
  assert.equal(listed.tools.filter((tool) => CORE_TOOL_NAMES.has(tool.name)).length, CORE_TOOL_NAMES.size);
  for (const [tool, args] of [
    ['knowledge_search', { query: 'Cortex' }],
    ['knowledge_neighbors', { entityId: 'feature:cortex' }],
    ['knowledge_graph_status', {}],
    ['usage_summary', { limit: 1 }],
    ['usage_sessions', { provider: 'codex', limit: 1 }],
    ['quota_status', { provider: 'codex' }],
    ['provider_cli_status', { provider: 'codex' }],
    ['provider_cli_update', { provider: 'codex', action: 'update' }],
    ['provider_cli_operation_status', { operationId: crypto.randomUUID() }],
    ['provider_cli_update_cancel', { operationId: crypto.randomUUID() }],
    ['session_rename', { provider: 'local', slug: 'project', conversationId: 'session', name: 'Focused work' }],
    ['session_pin', { provider: 'local', slug: 'project', conversationId: 'session', pinned: true }],
    ['project_rename', { provider: 'local', slug: 'project', name: 'Cortex Project' }],
    ['session_draft_open', { provider: 'codex', cwd: process.cwd() }],
    ['folder_list', { provider: 'codex', limit: 10 }],
    ['folder_create', { provider: 'codex', cwd: '/fixture/new' }],
    ['folder_rename', { provider: 'codex', folderId: 'sidebar-folder:fixture', name: 'Renamed' }],
    ['folder_remove', { provider: 'codex', folderId: 'sidebar-folder:fixture' }],
    ['session_move', { provider: 'codex', slug: 'project', conversationId: 'session', folderId: 'other' }],
    ['jarvis_live_open', {}],
    ['voice_provider_get', {}],
    ['voice_provider_set', { provider: 'claude' }],
    ['font_size_get', {}],
    ['font_size_set', { size: 'larger' }],
    ['project_tag_list', { provider: 'codex', slug: 'project' }],
    ['project_appearance_set', { provider: 'codex', slug: 'project', color: '#ff0000', tagId: null }],
    ['project_tag_create', { name: 'Clients', color: '#112233' }],
    ['project_tag_update', { tagId: 'tag:work', name: 'Jobs' }],
    ['project_tag_delete', { tagId: 'tag:work' }],
    ['tooling_inventory', { provider: 'codex', refresh: true }],
    ['council_preview', { members: [{ provider: 'codex' }], chairman: 'codex' }],
    ['council_run', { query: 'compare approaches', members: [{ provider: 'codex' }], chairman: 'codex' }],
    ['council_operation_status', { operationId: crypto.randomUUID() }],
    ['council_cancel', { operationId: crypto.randomUUID() }],
    ['cortex_update_status', {}],
  ] as const) {
    const result: any = await client.callTool({ name: tool, arguments: args });
    assert.equal(result.structuredContent.tool, tool);
    assert.equal(seen.at(-1)?.url, '/api/cortex-tools');
    assert.deepEqual(seen.at(-1)?.body, { tool, arguments: args });
    if (tool === 'council_operation_status') {
      // The page leaves the JSON readback and travels as an MCP-UI resource block.
      assert.equal(result.structuredContent.ui, undefined);
      assert.ok(!result.content[0].text.includes('<html>'));
      assert.deepEqual(result.content[1], { type: 'resource', resource: { uri: 'ui://cortex/council/fixture', mimeType: 'text/html', text: '<html>fixture</html>' } });
      // A Codex exec script that prints structuredContent must still carry the
      // page pointer the transcript parser looks for, ahead of any truncation.
      for (const printed of [JSON.stringify(result.structuredContent), result.content[0].text]) {
        assert.ok(printed.startsWith('{"resource":{"uri":"ui://cortex/council/fixture"}'), printed.slice(0, 80));
        assert.ok(!printed.includes('<html>'));
      }
    } else {
      assert.equal(result.content.length, 1);
      assert.equal(result.structuredContent.resource, undefined);
    }
  }
  __setReceiptDirectoryForTest(undefined);
fs.rmSync(councilReceiptDir, { recursive: true, force: true });
console.log('Cortex core tools verification passed: registered tools, capability gate, approval, bounded owner readback, stdio dispatch');
} finally {
  await client?.close();
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  unregisterApprovalTurn(turnId);
  unregisterActiveTurn(turnId);
}

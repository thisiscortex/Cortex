import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { ChatMessage } from '../lib/types';
// @ts-expect-error Bun's verifier-only module has no project ambient types.
const { mock } = await import('bun:test');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-conversation-mcp-'));
process.env.CORTEX_PROJECT_DIR = path.join(scratch, 'state');
const cwd = path.join(scratch, 'project'); fs.mkdirSync(cwd);
const parentFile = path.join(cwd, 'parent.jsonl'); fs.writeFileSync(parentFile, 'fixture owned source\n');
const secret = 'SECRET_MUST_STAY_PRIVATE';
let active = false;
let parentMessages: ChatMessage[] = [
  { role: 'user', text: 'task\n--- CORTEX_RUNTIME_MEMORY_START ---\nhidden_private_context\n--- CORTEX_RUNTIME_MEMORY_END ---' },
  { role: 'assistant', text: 'working', phase: 'commentary', thinking: 'private_reasoning' },
  { role: 'assistant', text: '', toolUses: [{ name: 'probe', input: { password: secret, safe: 'visible' } }] },
  { role: 'assistant', text: 'done 🐈 '.repeat(220), phase: 'final_answer' },
];
const childMessages: ChatMessage[] = [{ role: 'user', text: 'child task' }, { role: 'assistant', text: 'child result' }];
const engines = await import('../lib/engines');
const createTurns: any[] = [];
mock.module('../lib/agent-models', () => ({ resolveAgentTurnConfig: async () => ({ model: 'fixture-model', reasoning: undefined }) }));
mock.module('../lib/engines', () => ({ ...engines, getEngine: () => ({
  runTurn: async (input: any) => { createTurns.push(input); return { slug: 'created-slug', sessionId: 'created-id', reply: 'alive!' }; },
  getSessionFilePath: () => parentFile, getProjectDirectory: () => cwd,
  readSession: (_slug: string, id: string) => {
    if (id === 'missing-id') throw Object.assign(new Error('missing fixture'), { status: 404 });
    return { title: 'Fixture', activeTurn: active, messages: id === 'child-id' ? childMessages : parentMessages };
  },
}) }));
const sessionOpenBridge = await import('../lib/session-open/bridge');
const sessionOpenCalls: any[] = [];
mock.module('../lib/session-open/bridge', () => ({ ...sessionOpenBridge, requestSessionOpen: async (target: any) => {
  if (target.sessionId === 'bridge-fail') throw new sessionOpenBridge.SessionOpenBridgeError('session_open_failed', 'fixture native failure', 503);
  sessionOpenCalls.push(target); return { accepted: true, surface: target.surface };
} }));
const directories = await import('../lib/engines/session-directory');
mock.module('../lib/engines/session-directory', () => ({ ...directories, resolveSessionDirectory: () => ({ supported: true, cwd }) }));
const subagents = await import('../lib/subagents');
mock.module('../lib/subagents', () => ({ ...subagents, listSubagents: () => [{ id: 'agent1', name: 'helper', label: 'Helper', status: 'completed' }], readSubagentConversation: async () => ({ title: 'Helper', messages: childMessages }) }));
const project = await import('../lib/conversation-project');
let importCalls = 0;
mock.module('../lib/conversation-project', () => ({ ...project, importConversationProject: async (input: any) => {
  importCalls++;
  return project.persistConversationProject({ ...input, raw: { password: secret }, normalized: {
    title: 'Imported fixture', createdAt: null, updatedAt: null, activeNodeId: null, activeMessageIds: ['m1'],
    messages: [{ id: 'm1', parentId: null, role: 'user', createdAt: null, content: [{ type: 'text', text: 'Imported text' }], metadata: {} }],
    assetCandidates: [], warnings: ['Fixture has no downloadable assets'], fidelity: { rawConversation: 'partial', messageGraph: 'complete', assets: 'unavailable' },
  }, downloadAsset: async () => { throw new Error('No fixture assets'); } });
} }));
const { POST } = await import('../app/api/conversation-mcp/route');
const forkRoute = await import('../app/api/session-forks/route');
const forkStatus = await import('../app/api/session-forks/[forkId]/route');
const forkHistory = await import('../app/api/session-forks/[forkId]/history/route');
const mergeRoute = await import('../app/api/session-forks/[forkId]/merge/route');
const mergesRoute = await import('../app/api/session-merges/route');
const importRoute = await import('../app/api/conversation-projects/import/route');
const { mintInternalBrowserCapability } = await import('../lib/internal-browser-capability');
const { registerApprovalTurn, unregisterApprovalTurn, resolvePending } = await import('../lib/approval-registry');
const { registerActiveTurn, unregisterActiveTurn, requestActiveTurnStop } = await import('../lib/turn-control-registry');
const { claimSessionForkFirstSend } = await import('../lib/session-fork/dispatch');
const { mintSessionForkFirstSendCapability } = await import('../lib/session-fork/capability');
const { adoptDurableSessionForkTarget } = await import('../lib/session-fork/target-store');
const { readPendingMergesForParent, consumePendingMerges } = await import('../lib/session-fork/merge');
const { validateConversationTool } = await import('../lib/conversation-mcp/contract');
const { REALTIME_APPROVAL_TURN_PREFIX } = await import('../lib/cortex-turn-authority');
const { scrubLocalConciergeProviderEnvironment } = await import('../lib/local-concierge/mcp');
const approvals: any[] = [], dispatched: string[] = [];
let origin = '', turnId = 'turn-probe', sessionId = 'session-probe', cap = '', malformedImport = false, privateErrorCode = false, consumeImmediately = false;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
function register() {
  registerActiveTurn({ turnId, provider: 'codex', sessionId });
  registerApprovalTurn({ turnId, sessionId, permissionMode: 'full', send: (event: any) => { if (event.type === 'approval') approvals.push(event); } });
  cap = mintInternalBrowserCapability(sessionId, origin);
}
async function route(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/api/conversation-mcp') return POST(request);
  if (request.method !== 'GET') dispatched.push(url.pathname);
  if (url.pathname === '/api/session-forks') return forkRoute.POST(request);
  const match = /^\/api\/session-forks\/([^/]+)(?:\/(history|merge))?$/.exec(url.pathname);
  if (match) {
    const context = { params: Promise.resolve({ forkId: match[1] }) };
    if (match[2] === 'merge') {
      const response = await mergeRoute.POST(request, context);
      if (consumeImmediately && response.status === 201) {
        const receipt: any = await response.clone().json();
        consumePendingMerges({ merges: readPendingMergesForParent(receipt.parent) });
      }
      return response;
    }
    return match[2] === 'history' ? forkHistory.GET(request, context) : forkStatus.GET(request, context);
  }
  if (url.pathname === '/api/session-merges') return request.method === 'DELETE' ? mergesRoute.DELETE(request) : mergesRoute.GET(request);
  if (url.pathname === '/api/conversation-projects/import') return malformedImport ? json({ projectPath: '/wrong', archive: { source: { provider: 'wrong' } } }) : importRoute.POST(request);
  if (url.pathname === '/api/knowledge-graph/conversation-search') return json({ matches: [{ docId: 'conversation:codex:project/parent-id', title: 'Indexed fixture', snippet: 'task', project: 'project' }] });
  if (url.pathname === '/api/session-catalog') return json({ rows: [{ provider: url.searchParams.get('provider'), slug: 'project', sessionId: 'parent-id' }], nextCursor: null, coverage: { complete: false } });
  if (url.pathname === '/api/claude/conversations') return json([{ id: 'web-id', name: 'task Claude' }]);
  if (url.pathname === '/api/codex/conversations') return json({ items: [{ id: 'web-id', name: 'task ChatGPT' }], total: 1, nextOffset: null });
  if (url.pathname === '/api/gemini/conversations') return json({ items: [{ id: 'web-id', name: 'task Gemini' }, { id: 'other', name: 'Other' }], nextCursor: null });
  if (url.pathname === '/api/grok/conversations') return json({ code: privateErrorCode ? secret : 'GROK_WEB_LOGIN_REQUIRED', error: secret }, 401);
  if (url.pathname === '/api/cowork/sessions') return json([{ id: 'cowork-id', accountId: 'account', projectId: 'project', title: 'Cowork' }]);
  if (/\/conversation\//.test(url.pathname) || /^\/api\/cowork\/session\//.test(url.pathname)) return json({ title: 'Web fixture', messages: parentMessages });
  return json({ error: 'Unexpected fixture route' }, 404);
}
const server = http.createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const result = await route(new Request(`${origin}${req.url}`, { method: req.method, headers: req.headers as HeadersInit, ...(req.method === 'GET' ? {} : { body: Buffer.concat(chunks) }) }));
    res.writeHead(result.status, Object.fromEntries(result.headers)); res.end(await result.text());
  } catch { res.writeHead(500); res.end('{}'); }
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${(server.address() as any).port}`; register();
async function call(tool: string, args: any = {}, headers: Record<string, string> = {}) {
  return fetch(`${origin}/api/conversation-mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': cap, 'X-Cortex-Turn-Id': turnId, ...headers }, body: JSON.stringify({ tool, arguments: args }) });
}
async function value(tool: string, args: any = {}) { const response = await call(tool, args); assert.equal(response.status, 200, await response.clone().text()); return response.json() as Promise<any>; }
async function until(read: () => any, ready: (value: any) => boolean) {
  const end = Date.now() + 10000;
  for (;;) { const result = await read(); if (ready(result)) return result; assert.ok(Date.now() < end, 'fixture timed out'); await new Promise((resolve) => setTimeout(resolve, 10)); }
}
async function begin(tool: string, args: any, decision = 'allow') {
  const before = approvals.length, calls = dispatched.length;
  const receipt = await value(tool, args);
  await until(() => approvals.length, (n) => n > before);
  assert.deepEqual(approvals.at(-1).availableDecisions, ['allow', 'deny']);
  assert.equal(dispatched.length, calls, 'no write before approval, even in Full');
  resolvePending(approvals.at(-1).id, decision as any);
  return until(() => value('conversation_operation_status', { operationId: receipt.operation.id }), (s) => ['succeeded', 'failed', 'unknown'].includes(s.operation.state));
}
let client: Client | null = null;
try {
  assert.deepEqual(scrubLocalConciergeProviderEnvironment({ PATH: '/safe', ELECTRON_SESSION_OPEN_URL: 'private',
    ELECTRON_SESSION_OPEN_TOKEN: 'private' }), { PATH: '/safe' });
  assert.equal((await call('conversation_search', { query: 'task' }, { 'X-Cortex-Capability': '' })).status, 403);
  assert.equal((await call('conversation_search', { query: 'task' }, { 'X-Cortex-Capability': mintInternalBrowserCapability('other', origin) })).status, 403);
  assert.equal((await call('conversation_search', { query: 'task' }, { 'X-Cortex-Capability': mintInternalBrowserCapability(sessionId, 'http://127.0.0.1:1') })).status, 403);
  for (const body of [{ query: 'task', url: 'https://evil.invalid' }, { query: 'task', sources: ['local', 'local'] }, { query: 'task', limit: 0 }]) assert.equal((await call('conversation_search', body)).status, 400);
  assert.equal((await call('conversation_search', { query: 'x'.repeat(20000) })).status, 413);
  assert.throws(() => validateConversationTool({ tool: 'transcript_read', arguments: { source: 'local', provider: 'codex', slug: '..', conversationId: 'parent-id' } }));
  assert.throws(() => validateConversationTool({ tool: 'conversation_import', arguments: { source: 'chatgpt', conversationId: 'id', targetDirectory: 'relative', clientRequestId: 'id' } }));
  const search = await value('conversation_search', { query: 'task' });
  assert.equal(search.sections.length, 5); assert.equal(search.sections.find((s: any) => s.source === 'grok-web').ok, false);
  assert.equal(search.sections.find((s: any) => s.source === 'gemini').items.length, 1); assert.ok(!JSON.stringify(search).includes(secret));
  assert.deepEqual(search.sections.find((s: any) => s.source === 'local').items[0].readRef, { source: 'local', provider: 'codex', slug: 'project', conversationId: 'parent-id' });
  privateErrorCode = true;
  assert.ok(!JSON.stringify(await value('conversation_search', { query: 'task', sources: ['grok-web'] })).includes(secret)); privateErrorCode = false;
  for (const provider of ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']) {
    const page = await value('conversation_list', { source: 'local', provider }); assert.equal(page.provider, provider); assert.equal(page.coverage.complete, false);
    assert.equal((await value('transcript_read', { source: 'local', provider, slug: 'project', conversationId: 'parent-id' })).source, 'local');
  }
  for (const source of ['chatgpt', 'claude', 'gemini', 'cowork']) assert.equal((await value('conversation_list', { source })).source, source);
  const readArgs = { source: 'local', provider: 'codex', slug: 'project', conversationId: 'parent-id', maxChars: 256 };
  let content = '', cursor: string | undefined, firstCursor = '';
  do { const page = await value('transcript_read', { ...readArgs, ...(cursor ? { cursor } : {}) }); assert.ok(page.content.length <= 256); content += page.content; cursor = page.nextCursor; firstCursor ||= cursor || ''; } while (cursor);
  const transcript = JSON.parse(content);
  assert.equal(transcript.forkPoints[0].cutoff.version, 1);
  assert.deepEqual(transcript.turns[0].events.map((e: any) => e.type), ['user_instruction', 'assistant_update', 'tool_call', 'final_answer']);
  assert.ok(content.includes('🐈')); for (const hidden of [secret, 'private_reasoning', 'hidden_private_context']) assert.ok(!content.includes(hidden), hidden);
  assert.equal((await call('transcript_read', { ...readArgs, conversationId: 'other-id', cursor: firstCursor })).status, 409);
  parentMessages = [...parentMessages, { role: 'user', text: 'next' }, { role: 'assistant', text: 'later' }];
  assert.equal((await call('transcript_read', { ...readArgs, cursor: firstCursor })).status, 409);
  for (const source of ['chatgpt', 'claude', 'gemini', 'grok-web', 'cowork']) {
    const page = await value('transcript_read', { source, conversationId: 'web-id', ...(source === 'cowork' ? { accountId: 'account', projectId: 'project' } : {}), format: 'markdown' });
    assert.match(page.content, /assistant_update/); assert.ok(!page.content.includes(secret));
  }
  assert.equal((await value('subagent_list', { provider: 'codex', slug: 'project', conversationId: 'parent-id' })).subagents.length, 1);
  assert.equal((await call('subagent_list', { provider: 'local', slug: 'project', conversationId: 'parent-id' })).status, 422);
  assert.match((await value('transcript_read', { ...readArgs, agentId: 'agent1', maxChars: 24000 })).content, /child result/);
  const opened = await value('session_open', { provider: 'codex', slug: 'project', conversationId: 'parent-id', surface: 'popup' });
  assert.equal(opened.state, 'accepted'); assert.equal(opened.surface, 'popup');
  assert.deepEqual(sessionOpenCalls, [{ provider: 'codex', slug: 'project', sessionId: 'parent-id', surface: 'popup' }]);
  assert.equal((await call('session_open', { provider: 'codex', slug: 'project', conversationId: 'parent-id', surface: 'window' })).status, 400);
  const missingOpen = await call('session_open', { provider: 'codex', slug: 'project', conversationId: 'missing-id' });
  assert.equal(missingOpen.status, 404); assert.equal((await missingOpen.json() as any).diagnosticContext.target.feature, 'session-operation');
  const failedOpen = await call('session_open', { provider: 'codex', slug: 'project', conversationId: 'bridge-fail' });
  assert.equal(failedOpen.status, 503);
  const failedOpenBody: any = await failedOpen.json();
  assert.equal(failedOpenBody.code, 'session_open_failed'); assert.equal(failedOpenBody.diagnosticContext.state, 'failed');
  assert.equal(failedOpenBody.diagnosticContext.timeline.at(-1).facts.code, 'session_open_failed');
  const forkArgs = { sourceProvider: 'codex', sourceSlug: 'project', sourceSessionId: 'parent-id', targetProvider: 'claude', clientRequestId: 'fork-main' };
  const createArgs = { provider: 'codex', message: 'alive?', clientRequestId: 'create-main' };
  const createDenied = await begin('session_create', { ...createArgs, clientRequestId: 'create-denied' }, 'deny'); assert.equal(createDenied.operation.state, 'failed'); assert.equal(createTurns.length, 0);
  const created = await begin('session_create', createArgs); assert.equal(created.operation.state, 'succeeded');
  assert.deepEqual([created.operation.result.session.slug, created.operation.result.session.sessionId, created.operation.result.reply, created.operation.result.opened], ['created-slug', 'created-id', 'alive!', true]);
  assert.equal(createTurns.length, 1); assert.equal(createTurns[0].permissionMode, 'plan'); assert.equal(createTurns[0].prompt, 'alive?'); assert.deepEqual(createTurns[0].sessionMetadataOrigin, { kind: 'create' });
  assert.match(createTurns[0].cwd, /(cortex|w3i)-custom$/); assert.equal(sessionOpenCalls.at(-1)?.sessionId, 'created-id');
  assert.equal((await call('session_create', { ...createArgs, cwd: 'relative/dir', clientRequestId: 'create-rel' })).status, 400);
  assert.equal((await call('session_create', { provider: 'codex', clientRequestId: 'create-nomsg' })).status, 400);
  assert.equal((await call('session_create', { ...createArgs, open: 'yes', clientRequestId: 'create-open' })).status, 400);
  const denied = await begin('fork_create', { ...forkArgs, clientRequestId: 'fork-denied' }, 'deny'); assert.equal(denied.operation.state, 'failed');
  active = true;
  const busy = await begin('fork_create', { ...forkArgs, clientRequestId: 'fork-active' }); assert.equal(busy.operation.code, 'fork_source_active'); active = false;
  const fork = await begin('fork_create', forkArgs); assert.equal(fork.operation.state, 'succeeded'); assert.equal(fork.operation.result.state, 'ready_draft');
  const selected = await begin('fork_create', { ...forkArgs, clientRequestId: 'fork-selected', cutoff: transcript.forkPoints[0].cutoff });
  assert.equal(selected.operation.state, 'succeeded'); assert.equal(selected.operation.result.messageCount, 4);
  const forkId = fork.operation.result.forkId;
  const count = approvals.length;
  const retry = await value('fork_create', Object.fromEntries(Object.entries(forkArgs).reverse())); assert.equal(retry.operation.id, fork.operation.id); assert.equal(approvals.length, count);
  assert.equal((await call('fork_create', { ...forkArgs, targetProvider: 'kimi' })).status, 409);
  const state = await value('fork_read', { forkId, limit: 1 }); assert.equal(state.state, 'ready_draft'); assert.equal(state.history.messages.length, 1); assert.ok(!JSON.stringify(state).includes(secret));
  const unadopted = await begin('merge_create', { forkId, clientRequestId: 'merge-unadopted' }); assert.equal(unadopted.operation.code, 'merge_not_adopted');
  const capability = mintSessionForkFirstSendCapability({ forkId, provider: 'claude', cwd });
  const claim = claimSessionForkFirstSend({ capability, currentRequestDigest: 'a'.repeat(64) });
  adoptDurableSessionForkTarget({ forkId, lease: claim.lease, target: { provider: 'claude', sessionId: 'child-id', slug: 'child', cwd } });
  assert.equal((await value('fork_read', { forkId })).state, 'adopted');
  active = true; const childBusy = await begin('merge_create', { forkId, clientRequestId: 'merge-active' }); assert.equal(childBusy.operation.code, 'merge_child_active'); active = false;
  const merged = await begin('merge_create', { forkId, clientRequestId: 'merge-ready' }); assert.equal(merged.operation.state, 'succeeded'); assert.equal(merged.operation.result.state, 'pending');
  assert.equal((await value('merge_list', { provider: 'codex', conversationId: 'parent-id' })).items[0].state, 'pending');
  const discarded = await begin('merge_discard', { provider: 'codex', conversationId: 'parent-id', forkId, clientRequestId: 'merge-discard' }); assert.equal(discarded.operation.state, 'succeeded');
  assert.equal((await value('merge_list', { provider: 'codex', conversationId: 'parent-id' })).total, 0);
  consumeImmediately = true;
  const consumed = await begin('merge_create', { forkId, clientRequestId: 'merge-consumed-race' });
  assert.equal(consumed.operation.state, 'succeeded'); assert.equal(consumed.operation.result.state, 'consumed'); consumeImmediately = false;
  const mergedHistory = await value('merge_list', { provider: 'codex', conversationId: 'parent-id' });
  assert.equal(mergedHistory.items[0].state, 'consumed'); assert.equal(mergedHistory.items[0].messages, undefined);
  const target = path.join(scratch, 'imported');
  const imported = await begin('conversation_import', { source: 'chatgpt', conversationId: 'web-fixture-id', targetDirectory: target, clientRequestId: 'import-real' });
  assert.equal(imported.operation.state, 'succeeded', JSON.stringify(imported)); assert.equal(imported.operation.result.archive.completeness.rawConversation, 'partial');
  assert.equal(imported.operation.result.projectPath, target);
  const importedArchivePath = imported.operation.result.archivePath;
  assert.ok(typeof importedArchivePath === 'string' && importedArchivePath.startsWith(path.join(target, '.cortex', 'conversation-imports') + path.sep));
  assert.ok(fs.existsSync(path.join(importedArchivePath, 'conversation.json'))); assert.ok(!fs.readFileSync(path.join(importedArchivePath, 'source', 'raw.json'), 'utf8').includes(secret));
  await value('conversation_import', { source: 'chatgpt', conversationId: 'web-fixture-id', targetDirectory: target, clientRequestId: 'import-real' }); assert.equal(importCalls, 1);
  malformedImport = true;
  const unknownArgs = { source: 'chatgpt', conversationId: 'web-fixture-id', targetDirectory: path.join(scratch, 'unknown'), clientRequestId: 'import-unknown' };
  const unknown = await begin('conversation_import', unknownArgs); assert.equal(unknown.operation.state, 'unknown');
  assert.equal((await call('conversation_import', { ...unknownArgs, clientRequestId: 'import-duplicate' })).status, 409); malformedImport = false;
  // An approved write may not start after Stop. New turns in the same session can inspect receipts.
  const stopped = await value('fork_create', { ...forkArgs, sourceSessionId: 'stop-parent', clientRequestId: 'stop-before-dispatch' });
  await until(() => approvals.at(-1)?.command, (command) => command === 'cortex.fork_create');
  requestActiveTurnStop(turnId); resolvePending(approvals.at(-1).id, 'allow');
  assert.equal((await call('conversation_list', { source: 'local', provider: 'codex' })).status, 403);
  unregisterApprovalTurn(turnId); unregisterActiveTurn(turnId); turnId = 'turn-next'; register();
  const stoppedStatus = await until(() => value('conversation_operation_status', { operationId: stopped.operation.id }), (s) => s.operation.state === 'failed'); assert.equal(stoppedStatus.operation.code, 'turn_ended');
  const otherCap = mintInternalBrowserCapability('other-session', origin);
  registerActiveTurn({ turnId: 'other-turn', provider: 'codex', sessionId: 'other-session' }); registerApprovalTurn({ turnId: 'other-turn', sessionId: 'other-session', send: () => {} });
  assert.equal((await call('conversation_operation_status', { operationId: fork.operation.id }, { 'X-Cortex-Capability': otherCap, 'X-Cortex-Turn-Id': 'other-turn' })).status, 404);
  unregisterApprovalTurn('other-turn'); unregisterActiveTurn('other-turn');
  // A realtime voice call carries the call's approval id; its executor turn runs under its own id for the same session.
  const voiceCap = mintInternalBrowserCapability('voice-session', origin), callTurn = `${REALTIME_APPROVAL_TURN_PREFIX}voice-session:call-1`, voiceApprovals: any[] = [];
  const voiceCall = (tool: string, args: any = {}) => call(tool, args, { 'X-Cortex-Capability': voiceCap, 'X-Cortex-Turn-Id': callTurn });
  registerApprovalTurn({ turnId: callTurn, sessionId: 'voice-session', send: (event: any) => { if (event.type === 'approval') voiceApprovals.push(event); } });
  assert.equal((await voiceCall('conversation_list', { source: 'local', provider: 'codex' })).status, 403, 'an idle call has no executor turn');
  registerActiveTurn({ turnId: 'voice-turn', provider: 'codex', sessionId: 'voice-session' });
  assert.equal((await voiceCall('conversation_list', { source: 'local', provider: 'codex' })).status, 200, 'the running voice executor turn authorizes the call id');
  const voiceReceipt: any = await (await voiceCall('fork_create', { ...forkArgs, clientRequestId: 'fork-voice' })).json();
  await until(() => voiceApprovals.length, (n) => n > 0); resolvePending(voiceApprovals.at(-1).id, 'deny');
  const voiceStatus = await until(async () => (await voiceCall('conversation_operation_status', { operationId: voiceReceipt.operation.id })).json(), (s: any) => s.operation?.state === 'failed');
  assert.equal(voiceStatus.ok, true, 'the voice approval resolves on the call and its receipt reads back');
  requestActiveTurnStop('voice-turn'); assert.equal((await voiceCall('conversation_list', { source: 'local', provider: 'codex' })).status, 403, 'Stop revokes the call id');
  unregisterActiveTurn('voice-turn'); unregisterApprovalTurn(callTurn);
  assert.equal((await voiceCall('conversation_list', { source: 'local', provider: 'codex' })).status, 403, 'an ended call has no authority');
  for (const profile of [{ capability: false, turn: false, voice: false }, { capability: true, turn: false, voice: false }, { capability: false, turn: true, voice: false }, { capability: true, turn: true, voice: false }, { capability: true, turn: true, voice: true }]) {
    const authorized = profile.capability && profile.turn;
    client = new Client({ name: 'conversation-probe', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ['scripts/cortex-mcp/server.mjs'], env: { ...process.env as Record<string, string>, CORTEX_CAPABILITY_ORIGIN: origin, CORTEX_LOCAL_LLM_AGENT_ENABLED: '0', CORTEX_BROWSER_AGENT_ACTIONS: '[]', CORTEX_CAPABILITY: profile.capability ? cap : '', CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: profile.turn ? turnId : '', CORTEX_REALTIME_VOICE_SESSION_ID: profile.voice ? sessionId : '' }, stderr: 'pipe' }));
    const { CONVERSATION_TOOL_NAMES } = await import('../scripts/cortex-mcp/conversation-tools.mjs');
    const listed = await client.listTools(); assert.equal(listed.tools.filter((t) => CONVERSATION_TOOL_NAMES.has(t.name)).length, authorized ? 13 : 0);
    if (authorized) { const result: any = await client.callTool({ name: 'conversation_search', arguments: { query: 'task', sources: ['local'] } }); assert.equal(result.structuredContent.ok, true); }
    await client.close(); client = null;
  }
  console.log('conversation MCP verification passed: stdio/HTTP authority, bounded ordered/redacted reads, desktop session open, real fork/adoption/merge/import fixtures, approval, deduplication, Stop and unknown receipts');
} finally {
  await client?.close(); unregisterApprovalTurn(turnId); unregisterActiveTurn(turnId);
  await new Promise<void>((resolve) => server.close(() => resolve())); fs.rmSync(scratch, { recursive: true, force: true });
}

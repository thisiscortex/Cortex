import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { POST as mcpAgentRoute } from '../app/api/mcp/agent/route';
import { POST as approvalRoute } from '../app/api/session/[slug]/[sessionId]/approval/route';
import { rebindApprovalTurnSession, registerApprovalTurn, unregisterApprovalTurn } from '../lib/approval-registry';
import { mintInternalBrowserCapability } from '../lib/internal-browser-capability';
import { resetMcpAgentManagementForTests, setMcpAgentBackendForTests } from '../lib/mcp-agent-management';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';
import { markMuseMcpSession } from '../lib/native-agent-mcp';
import type { EngineKind } from '../lib/engines/types';
import type { McpServer, McpServerInput } from '../lib/mcp';

const SECRET = 'e2e-secret-must-never-escape';
const servers = new Map<EngineKind, McpServer[]>([
  ['codex', [
    { name: 'fixed', transport: 'stdio', command: 'node fixed.mjs', status: 'connected', provider: 'codex', removable: false, pluginId: 'fixed@fixture' },
    { name: 'claude-ai', transport: 'http', url: 'https://example.test/mcp', status: 'connected', provider: 'codex', removable: false, managedBy: 'claude.ai' },
  ]],
]);
const runtimeCalls: Array<'muse' | undefined> = [];
const mutations: Array<{ op: 'add' | 'remove'; provider: EngineKind; runtime?: 'muse'; input?: McpServerInput; name?: string }> = [];

setMcpAgentBackendForTests({
  async list(provider, options) { runtimeCalls.push(options?.runtime); return servers.get(provider) ?? []; },
  add(provider, input, runtime) {
    mutations.push({ op: 'add', provider, input, runtime });
    const next: McpServer = {
      name: input.name,
      transport: input.transport,
      command: input.transport === 'stdio' ? [input.command, ...(input.args ?? [])].filter(Boolean).join(' ') : undefined,
      url: input.transport === 'http' ? input.url : undefined,
      status: input.transport === 'http' ? 'needs_auth' : 'unknown',
      provider,
      removable: true,
    };
    servers.set(provider, [...(servers.get(provider) ?? []), next]);
  },
  remove(provider, name, runtime) {
    mutations.push({ op: 'remove', provider, name, runtime });
    servers.set(provider, (servers.get(provider) ?? []).filter((server) => server.name !== name));
  },
});

let origin = '';
const host = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const request = new Request(`${origin}${req.url}`, {
    method: req.method,
    headers: req.headers as HeadersInit,
    ...(req.method === 'GET' ? {} : { body: Buffer.concat(chunks) }),
  });
  const response = req.url === '/api/mcp/agent' && req.method === 'POST'
    ? await mcpAgentRoute(request)
    : req.url === '/api/session/fixture/session/approval' && req.method === 'POST'
      ? await approvalRoute(request)
      : new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
});
await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${(host.address() as AddressInfo).port}`;

type Turn = { turnId: string; sessionId: string; capability: string; approvals: any[] };
const liveTurns = new Set<string>();
function startTurn(
  turnId: string,
  sessionId: string,
  options: { provider?: EngineKind; user?: boolean; window?: boolean } = {},
): Turn {
  const approvals: any[] = [];
  registerActiveTurn({
    turnId,
    provider: options.provider ?? 'codex',
    slug: 'fixture',
    sessionId,
    initiation: options.user === false ? 'system' : 'user',
  });
  registerApprovalTurn({
    turnId,
    sessionId,
    send: (event: any) => { if (event?.type === 'approval') approvals.push(event); },
    handoffWindow: options.window !== false,
  });
  liveTurns.add(turnId);
  return { turnId, sessionId, capability: mintInternalBrowserCapability(sessionId, origin), approvals };
}
function stopTurn(turn: Turn): void {
  unregisterApprovalTurn(turn.turnId);
  unregisterActiveTurn(turn.turnId);
  liveTurns.delete(turn.turnId);
}
async function clientFor(turn: Turn, extra: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: 'mcp-management-e2e', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['scripts/cortex-mcp/server.mjs'],
    env: {
      ...process.env as Record<string, string>,
      CORTEX_CAPABILITY_ORIGIN: origin,
      CORTEX_CAPABILITY: turn.capability,
      CORTEX_CAPABILITY_SESSION_ID: turn.sessionId,
      CORTEX_BROWSER_DEVTOOLS_APPROVAL_TURN_ID: turn.turnId,
      CORTEX_LOCAL_LLM_AGENT_ENABLED: '0',
      CORTEX_BROWSER_AGENT_ACTIONS: '[]',
      ...extra,
    },
    stderr: 'pipe',
  }));
  return client;
}
async function waitFor(read: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!read()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
function structured(result: any): any {
  return result.structuredContent ?? JSON.parse(result.content?.[0]?.text || '{}');
}
async function decideCard(id: string, decision: 'allow' | 'deny' | 'reply_in_chat'): Promise<void> {
  const response = await fetch(`${origin}/api/session/fixture/session/approval`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, decision }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
}

let first: Turn | null = null;
let firstClient: Client | null = null;
const extraClients: Client[] = [];
try {
  first = startTurn('mcp-e2e-turn-1', 'mcp-e2e-session', { window: true });
  firstClient = await clientFor(first);
  const toolNames = (await firstClient.listTools()).tools.map((tool) => tool.name);
  for (const name of ['mcp_list', 'mcp_add', 'mcp_remove', 'mcp_confirm', 'mcp_cancel']) {
    assert.ok(toolNames.includes(name), `${name} must be exposed in authorized typed turns`);
  }

  const badCapability = await fetch(`${origin}/api/mcp/agent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': 'bad', 'X-Cortex-Turn-Id': first.turnId },
    body: JSON.stringify({ tool: 'mcp_list', arguments: {} }),
  });
  assert.equal(badCapability.status, 403);

  const listed = structured(await firstClient.callTool({ name: 'mcp_list', arguments: { refresh: true } }));
  assert.equal(listed.ok, true);
  assert.equal(JSON.stringify(listed).includes(SECRET), false);
  assert.deepEqual(listed.servers.map((server: any) => server.name), ['fixed', 'claude-ai']);

  const addPromise = firstClient.callTool({
    name: 'mcp_add',
    arguments: {
      name: 'card-server', transport: 'stdio', command: '/path with spaces/node',
      args: ['--flag', 'value with spaces'], env: { TOKEN: SECRET },
    },
  });
  await waitFor(() => first!.approvals.length === 1, 'MCP add approval');
  const card = first.approvals[0];
  assert.equal(card.title, 'Add MCP server "card-server"?');
  assert.equal(card.command, '"/path with spaces/node" --flag "value with spaces"');
  assert.deepEqual(card.availableDecisions, ['allow', 'deny', 'reply_in_chat']);
  assert.equal(JSON.stringify(card).includes(SECRET), false);
  assert.match(card.body, /TOKEN: ••••/);
  await decideCard(card.id, 'allow');
  const added = structured(await addPromise);
  assert.equal(added.ok, true);
  assert.equal(mutations.at(-1)?.input?.env?.TOKEN, SECRET, 'the backend receives the secret exactly once');
  assert.equal(JSON.stringify(added).includes(SECRET), false, 'the tool response never returns the secret');
  assert.match(added.note, /new chat|restart/i);

  // Declining a card discards the pending mutation and leaves backend state unchanged.
  const beforeDecline = mutations.length;
  const removePromise = firstClient.callTool({ name: 'mcp_remove', arguments: { name: 'card-server' } });
  await waitFor(() => first!.approvals.length === 2, 'MCP remove approval');
  await decideCard(first.approvals[1].id, 'deny');
  const declined = structured(await removePromise);
  assert.equal(declined.code, 'approval_denied');
  assert.equal(mutations.length, beforeDecline);

  // Choosing Reply in chat closes the card but retains one pending mutation.
  const chatPromise = firstClient.callTool({
    name: 'mcp_add', arguments: { name: 'chat-server', transport: 'http', url: 'https://example.test/chat-mcp' },
  });
  await waitFor(() => first!.approvals.length === 3, 'Reply in chat approval');
  await decideCard(first.approvals[2].id, 'reply_in_chat');
  const chatRequired = structured(await chatPromise);
  assert.equal(chatRequired.code, 'confirmation_required');
  assert.ok(chatRequired.pendingId);
  assert.equal(JSON.stringify(chatRequired).includes(SECRET), false);

  const sameTurn = structured(await firstClient.callTool({ name: 'mcp_confirm', arguments: { pendingId: chatRequired.pendingId } }));
  assert.equal(sameTurn.code, 'confirmation_user_turn_required');

  // A system/auto turn is not a user reply and cannot confirm.
  stopTurn(first); first = null;
  const automatic = startTurn('mcp-e2e-turn-auto', 'mcp-e2e-session', { user: false, window: false });
  const automaticClient = await clientFor(automatic); extraClients.push(automaticClient);
  const automaticResult = structured(await automaticClient.callTool({ name: 'mcp_confirm', arguments: { pendingId: chatRequired.pendingId } }));
  assert.equal(automaticResult.code, 'confirmation_user_turn_required');
  stopTurn(automatic);

  // A later real user message can apply exactly once.
  const confirmation = startTurn('mcp-e2e-turn-confirm', 'mcp-e2e-session', { user: true, window: false });
  const confirmationClient = await clientFor(confirmation); extraClients.push(confirmationClient);
  const confirmed = structured(await confirmationClient.callTool({ name: 'mcp_confirm', arguments: { pendingId: chatRequired.pendingId } }));
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.servers.find((server: any) => server.name === 'chat-server')?.status, 'needs_auth');
  assert.match(confirmed.note, /sign-in|\/mcp/i);
  const replay = structured(await confirmationClient.callTool({ name: 'mcp_confirm', arguments: { pendingId: chatRequired.pendingId } }));
  assert.equal(replay.code, 'pending_not_found');

  // Changed input invalidates the old pending id, and cancel is also one-shot.
  const oldPending = structured(await confirmationClient.callTool({
    name: 'mcp_add', arguments: { name: 'old-name', transport: 'stdio', command: 'node' },
  }));
  const newPending = structured(await confirmationClient.callTool({
    name: 'mcp_add', arguments: { name: 'new-name', transport: 'stdio', command: 'node' },
  }));
  assert.notEqual(oldPending.pendingId, newPending.pendingId);
  assert.equal(structured(await confirmationClient.callTool({ name: 'mcp_confirm', arguments: { pendingId: oldPending.pendingId } })).code, 'pending_not_found');
  assert.equal(structured(await confirmationClient.callTool({ name: 'mcp_cancel', arguments: { pendingId: newPending.pendingId } })).ok, true);
  assert.equal(structured(await confirmationClient.callTool({ name: 'mcp_cancel', arguments: { pendingId: newPending.pendingId } })).code, 'pending_not_found');

  // Preflight refuses changes the provider CLI cannot perform.
  assert.equal(structured(await confirmationClient.callTool({
    name: 'mcp_add', arguments: { name: 'fixed', transport: 'stdio', command: 'node' },
  })).code, 'server_exists');
  assert.equal(structured(await confirmationClient.callTool({ name: 'mcp_remove', arguments: { name: 'fixed' } })).code, 'server_not_removable');
  assert.equal(structured(await confirmationClient.callTool({ name: 'mcp_remove', arguments: { name: 'claude-ai' } })).code, 'server_managed_elsewhere');
  assert.equal(structured(await confirmationClient.callTool({ name: 'mcp_remove', arguments: { name: 'cortex' } })).code, 'protected_server');
  stopTurn(confirmation);

  const unsupported = startTurn('mcp-e2e-turn-unsupported', 'mcp-e2e-unsupported', { provider: 'local', window: false });
  const unsupportedClient = await clientFor(unsupported); extraClients.push(unsupportedClient);
  assert.equal(structured(await unsupportedClient.callTool({ name: 'mcp_list', arguments: {} })).code, 'unsupported_provider');
  stopTurn(unsupported);

  // Both added runtimes use the same approval host; Muse's persistent worker
  // resolves the current turn instead of reusing its session-start turn id.
  for (const provider of ['antigravity', 'meta'] as const) {
    const turn = startTurn(`native-${provider}`, `native-session-${provider}`);
    if (provider === 'meta') markMuseMcpSession(turn.sessionId);
    // startTurn defaults to codex, so explicitly register the actual provider.
    stopTurn(turn);
    const native = startTurn(`native-${provider}`, turn.sessionId, { provider });
    const client = await clientFor(native, provider === 'meta' ? { CORTEX_MCP_MANAGEMENT_ONLY: '1' } : {});
    extraClients.push(client);
    if (provider === 'meta') {
      assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ['mcp_add', 'mcp_cancel', 'mcp_confirm', 'mcp_list', 'mcp_remove']);
      await assert.rejects(client.callTool({ name: 'conversation_list', arguments: {} }), /management only/);
    }
    assert.equal(structured(await client.callTool({ name: 'mcp_list', arguments: {} })).ok, true);
    assert.equal(runtimeCalls.at(-1), provider === 'meta' ? 'muse' : undefined);
    if (provider === 'antigravity') {
      assert.equal(structured(await client.callTool({ name: 'mcp_add', arguments: { name: 'http', transport: 'http', url: 'https://example.test', env: { TOKEN: 'not-supported' } } })).code, 'invalid_arguments');
    }
    const add = client.callTool({ name: 'mcp_add', arguments: { name: `native-${provider}`, transport: 'stdio', command: 'node' } });
    await waitFor(() => native.approvals.length === 1, 'native add approval');
    await decideCard(native.approvals[0].id, 'allow');
    assert.equal(structured(await add).ok, true);
    assert.equal(mutations.at(-1)?.runtime, provider === 'meta' ? 'muse' : undefined);
    stopTurn(native);
    const next = startTurn(`native-next-${provider}`, turn.sessionId, { provider });
    const nextClient = provider === 'meta' ? client : await clientFor(next);
    if (nextClient !== client) extraClients.push(nextClient);
    const remove = nextClient.callTool({ name: 'mcp_remove', arguments: { name: `native-${provider}` } });
    await waitFor(() => next.approvals.length === 1, 'native remove approval on new turn');
    await decideCard(next.approvals[0].id, 'allow');
    assert.equal(structured(await remove).ok, true);
    assert.equal(mutations.at(-1)?.runtime, provider === 'meta' ? 'muse' : undefined);
    stopTurn(next);
    if (provider === 'meta') assert.equal(structured(await client.callTool({ name: 'mcp_list', arguments: {} })).code, 'mcp_capability_invalid');
  }

  // A voice call keeps one approval id; each executor turn runs under its own id.
  const voiceApprovalId = 'codex-realtime:mcp-e2e-voice:fixture';
  registerActiveTurn({ turnId: 'mcp-e2e-voice-turn', provider: 'codex', sessionId: 'mcp-e2e-voice' });
  registerApprovalTurn({ turnId: voiceApprovalId, sessionId: 'mcp-e2e-voice', send: () => {} });
  liveTurns.add('mcp-e2e-voice-turn');
  liveTurns.add(voiceApprovalId);
  const voice: Turn = { turnId: voiceApprovalId, sessionId: 'mcp-e2e-voice', capability: mintInternalBrowserCapability('mcp-e2e-voice', origin), approvals: [] };
  const voiceClient = await clientFor(voice, { CORTEX_REALTIME_VOICE_SESSION_ID: voice.sessionId }); extraClients.push(voiceClient);
  const voiceTools = (await voiceClient.listTools()).tools.map((tool) => tool.name);
  assert.deepEqual(voiceTools.filter((name) => name.startsWith('mcp_')), ['mcp_list'], 'voice workers may list MCP servers, never change them');
  assert.equal(structured(await voiceClient.callTool({ name: 'mcp_list', arguments: {} })).ok, true);
  await assert.rejects(
    voiceClient.callTool({ name: 'mcp_remove', arguments: { name: 'fixed' } }),
    /unavailable/i,
    'voice workers must reject a direct call to a change tool',
  );
  // A call opened on a new chat: rebound to the provider's session, worker still holding the draft capability.
  const draftApprovalId = 'codex-realtime:draft-voice-e2e:fixture';
  registerApprovalTurn({ turnId: draftApprovalId, sessionId: 'draft-voice-e2e', send: () => {} });
  liveTurns.add(draftApprovalId);
  const draft: Turn = { turnId: draftApprovalId, sessionId: 'draft-voice-e2e', capability: mintInternalBrowserCapability('draft-voice-e2e', origin), approvals: [] };
  const draftClient = await clientFor(draft, { CORTEX_REALTIME_VOICE_SESSION_ID: draft.sessionId }); extraClients.push(draftClient);
  rebindApprovalTurnSession(draftApprovalId, 'mcp-e2e-voice');
  assert.equal(structured(await draftClient.callTool({ name: 'mcp_list', arguments: {} })).ok, true, 'a voice call that started as a draft may still list');
  unregisterApprovalTurn(draftApprovalId);
  liveTurns.delete(draftApprovalId);
  stopTurn(voice);
  unregisterActiveTurn('mcp-e2e-voice-turn');
  liveTurns.delete('mcp-e2e-voice-turn');
  const ended = await voiceClient.callTool({ name: 'mcp_list', arguments: {} });
  assert.equal(structured(ended).code, 'mcp_capability_invalid', 'no listing once the voice turn is over');

  console.log('PASS: MCP management E2E covered stdio tool gating, host authority, card/chat confirmation, redaction, preflight, apply-once and provider limits');
} finally {
  await firstClient?.close();
  for (const client of extraClients) await client.close().catch(() => {});
  if (first) stopTurn(first);
  for (const turnId of [...liveTurns]) {
    unregisterApprovalTurn(turnId);
    unregisterActiveTurn(turnId);
  }
  resetMcpAgentManagementForTests();
  await new Promise<void>((resolve) => host.close(() => resolve()));
}

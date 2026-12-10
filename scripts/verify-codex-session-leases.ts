import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  bindCodexSessionLease,
  clearCodexProviderTurn,
  codexAppApprovalReference,
  codexSessionLease,
  codexSessionLeaseHandle,
  isCodexAppApprovalReference,
  isCodexSessionLease,
  recordCodexProviderTurn,
  releaseCodexSessionLease,
  releaseCodexSessionLeaseProcess,
  retainCodexSessionLease,
  resolveCodexAppApprovalReference,
  resolveCodexLeaseTurn,
  resolveCodexScopedLease,
} from '../lib/codex-session-leases';
import { POST as postResolve } from '../app/api/codex-lease/resolve/route';
import { registerApprovalTurn, resolveQuestionAnswers, unregisterApprovalTurn } from '../lib/approval-registry';
import { POST as postQuestion } from '../app/api/questions/request/route';

// A thread keeps one lease while a process serves it, so its spawn options stay stable.
const lease = codexSessionLease('thread-a');
assert.ok(isCodexSessionLease(lease));
assert.equal(codexSessionLease('thread-a'), lease, 'the live lease is reused for the same thread');
assert.notEqual(codexSessionLease('thread-b'), lease, 'each thread has its own lease');

// No running turn: the lease alone grants nothing.
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-a', providerTurnId: 'pt-1' }), null);

recordCodexProviderTurn('thread-a', 'pt-1', 'cortex-turn-1');
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-a', providerTurnId: 'pt-1' }), 'cortex-turn-1');
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-a', providerTurnId: 'pt-0' }), null, 'an earlier provider turn is refused');
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-b', providerTurnId: 'pt-1' }), null, 'a lease is refused for another thread');
assert.equal(resolveCodexLeaseTurn({ lease: 'f'.repeat(64), threadId: 'thread-a', providerTurnId: 'pt-1' }), null, 'an unknown lease is refused');
assert.equal(resolveCodexLeaseTurn({ lease: 'not-a-lease', threadId: 'thread-a', providerTurnId: 'pt-1' }), null);

// The next turn on the same process resolves through the same lease.
clearCodexProviderTurn('thread-a', 'cortex-turn-1');
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-a', providerTurnId: 'pt-1' }), null, 'a finished turn is refused');
recordCodexProviderTurn('thread-a', 'pt-2', 'cortex-turn-2');
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-a', providerTurnId: 'pt-2' }), 'cortex-turn-2');
clearCodexProviderTurn('thread-a', 'cortex-turn-1');
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-a', providerTurnId: 'pt-2' }), 'cortex-turn-2', 'clearing a stale turn leaves the running one');

// The process ended: its lease is gone and the next process gets a new one.
releaseCodexSessionLease('thread-a');
assert.equal(resolveCodexLeaseTurn({ lease, threadId: 'thread-a', providerTurnId: 'pt-2' }), null, 'a released lease is refused');
const nextLease = codexSessionLease('thread-a');
assert.notEqual(nextLease, lease, 'a new process gets a new lease');
clearCodexProviderTurn('thread-a', 'cortex-turn-2');

// A new thread's lease is unbound until Codex assigns the id, and never moves after.
const draft = codexSessionLease(undefined);
recordCodexProviderTurn('thread-new', 'pt-n', 'cortex-turn-n');
assert.equal(resolveCodexLeaseTurn({ lease: draft, threadId: 'thread-new', providerTurnId: 'pt-n' }), null, 'an unbound lease is refused');
bindCodexSessionLease(draft, 'thread-new');
assert.equal(resolveCodexLeaseTurn({ lease: draft, threadId: 'thread-new', providerTurnId: 'pt-n' }), 'cortex-turn-n');
assert.equal(codexSessionLease('thread-new'), draft, 'the bound draft serves the thread’s later turns');
bindCodexSessionLease(draft, 'thread-other');
assert.equal(codexSessionLease('thread-other') === draft, false, 'a bound lease cannot be rebound');

// The question route resolves a lease to the running Cortex turn's question card.
const sent: any[] = [];
registerApprovalTurn({ turnId: 'cortex-turn-n', sessionId: 'thread-new', send: (event) => sent.push(event) });
const questions = [{ header: 'Color', question: 'Choose a color', options: [{ label: 'Blue' }, { label: 'Green' }] }];
const answered = postQuestion(new Request('http://127.0.0.1:3000/api/questions/request', {
  method: 'POST',
  body: JSON.stringify({ lease: draft, threadId: 'thread-new', providerTurnId: 'pt-n', questions }),
}));
for (let attempt = 0; attempt < 50 && !sent.some((event) => event.kind === 'question'); attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 10));
}
const card = sent.find((event) => event.kind === 'question');
assert.ok(card, 'a leased question reaches the running turn');
assert.equal(resolveQuestionAnswers(card.id, { 0: ['Blue'] }), 'resolved');
assert.deepEqual(await (await answered).json(), { answers: { 0: ['Blue'] } });

const wrongTurn = await postQuestion(new Request('http://127.0.0.1:3000/api/questions/request', {
  method: 'POST',
  body: JSON.stringify({ lease: draft, threadId: 'thread-new', providerTurnId: 'pt-stale', questions }),
}));
assert.equal(wrongTurn.status, 400, 'a call from another provider turn gets no question card');
assert.equal(sent.filter((event) => event.kind === 'question').length, 1);
unregisterApprovalTurn('cortex-turn-n');
clearCodexProviderTurn('thread-new', 'cortex-turn-n');
releaseCodexSessionLease('thread-new');


// ---- Scoped leases: each Cortex MCP child resolves only its own credentials. ----
const handle = codexSessionLeaseHandle('thread-c');
assert.deepEqual(codexSessionLeaseHandle('thread-c'), handle, 'a live thread keeps one handle');
assert.equal(new Set([handle.token, ...Object.values(handle.scoped)]).size, 1 + Object.keys(handle.scoped).length, 'scoped leases are distinct tokens');
const credentials = { crm: { token: 'c'.repeat(64), sessionId: 'thread-c', turnId: 'cortex-turn-c' }, concierge: { token: 'd'.repeat(64) } };
recordCodexProviderTurn('thread-c', 'pt-c', 'cortex-turn-c', credentials);
const call = { threadId: 'thread-c', providerTurnId: 'pt-c' };
assert.deepEqual(resolveCodexScopedLease({ lease: handle.scoped.crm, ...call }), { scope: 'crm', turnId: 'cortex-turn-c', credentials: credentials.crm });
assert.deepEqual(resolveCodexScopedLease({ lease: handle.scoped.concierge, ...call }), { scope: 'concierge', turnId: 'cortex-turn-c', credentials: credentials.concierge });
assert.deepEqual(resolveCodexScopedLease({ lease: handle.scoped.cortex, ...call })?.credentials, {}, 'the cortex scope gets the turn only');
assert.equal(resolveCodexScopedLease({ lease: handle.token, ...call }), null, 'the process lease is not a scoped lease');
assert.equal(resolveCodexScopedLease({ lease: handle.scoped['app-approval'], ...call }), null, 'the app approval scope never reads credentials');
assert.equal(resolveCodexScopedLease({ lease: handle.scoped.crm, threadId: 'thread-c', providerTurnId: 'pt-old' }), null);

// The resolve route: loopback only, and only for the running provider turn.
const resolveRequest = (host: string, body: unknown) => postResolve(new Request(`http://${host}/api/codex-lease/resolve`, { method: 'POST', body: JSON.stringify(body) }));
const resolved = await resolveRequest('127.0.0.1:3000', { lease: handle.scoped.crm, ...call });
assert.equal(resolved.status, 200);
assert.deepEqual(await resolved.json(), { turnId: 'cortex-turn-c', credentials: credentials.crm });
assert.equal((await resolveRequest('127.0.0.1:3000', { lease: handle.scoped.crm, threadId: 'thread-c', providerTurnId: 'pt-old' })).status, 403);
assert.equal((await resolveRequest('example.com', { lease: handle.scoped.crm, ...call })).status, 403, 'only loopback may resolve');

// App MCPs (third-party, no `_meta`): a stable reference that names the turn running now.
const reference = codexAppApprovalReference(handle);
assert.ok(isCodexAppApprovalReference(reference));
assert.match(reference, /^[A-Za-z0-9._:-]{1,512}$/, 'the reference fits the approvals route turn id pattern');
assert.equal(resolveCodexAppApprovalReference(reference), 'cortex-turn-c');
clearCodexProviderTurn('thread-c', 'cortex-turn-c');
assert.equal(resolveCodexAppApprovalReference(reference), null, 'no running turn, no approval');
recordCodexProviderTurn('thread-c', 'pt-c2', 'cortex-turn-c2', credentials);
assert.equal(resolveCodexAppApprovalReference(reference), 'cortex-turn-c2', 'the same reference follows the next turn');

// ---- Real MCP children in lease mode against a host that resolves with the real registry. ----
const hostCalls: Array<{ path: string; headers: http.IncomingHttpHeaders; body: any }> = [];
const host = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : null;
    hostCalls.push({ path: req.url || '', headers: req.headers, body });
    const reply = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.url === '/api/codex-lease/resolve') {
      const scoped = resolveCodexScopedLease(body);
      return scoped ? reply(200, { turnId: scoped.turnId, credentials: scoped.credentials }) : reply(403, { error: 'This tool needs an active Cortex turn.' });
    }
    if (req.url === '/api/appstore/crm/mcp' || req.url === '/api/local-concierge/mcp') return reply(200, { ok: true, result: { served: true } });
    if (req.url?.startsWith('/api/session/usage-self')) return reply(200, { session: { total: 1 } });
    return reply(404, { error: 'unknown' });
  });
});
await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', () => resolve()));
const origin = `http://127.0.0.1:${(host.address() as AddressInfo).port}`;
const meta = { threadId: 'thread-c', 'x-codex-turn-metadata': { turn_id: 'pt-c2' } };
const staleMeta = { threadId: 'thread-c', 'x-codex-turn-metadata': { turn_id: 'pt-c' } };

async function withMcp(script: string, env: Record<string, string>, run: (client: Client) => Promise<void>): Promise<void> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(process.cwd(), script)], env: { ...process.env, ...env } as Record<string, string> });
  const client = new Client({ name: 'codex-lease-verifier', version: '1.0.0' });
  try {
    await client.connect(transport);
    await run(client);
  } finally {
    await client.close().catch(() => {});
  }
}

try {
  await withMcp('scripts/crm-mcp/server.mjs', { CORTEX_CRM_MCP_URL: `${origin}/api/appstore/crm/mcp`, CORTEX_CRM_MCP_LEASE: handle.scoped.crm, CORTEX_CRM_INSTALLED: '0' }, async (client) => {
    await client.callTool({ name: 'installation_status', arguments: {}, _meta: meta });
    const crmCall = hostCalls.find((entry) => entry.path === '/api/appstore/crm/mcp')!;
    assert.equal(crmCall.headers['x-cortex-crm-token'], credentials.crm.token, 'CRM sends the running turn’s token');
    assert.equal(crmCall.headers['x-cortex-crm-turn'], credentials.crm.turnId);
    assert.equal(crmCall.headers['x-cortex-crm-session'], credentials.crm.sessionId);
    const stale = await client.callTool({ name: 'installation_status', arguments: {}, _meta: staleMeta }).catch((error: Error) => ({ isError: true, error }));
    assert.equal((stale as { isError?: boolean }).isError, true, 'a stale provider turn reaches no CRM bridge');
    assert.equal(hostCalls.filter((entry) => entry.path === '/api/appstore/crm/mcp').length, 1);
  });
  await withMcp('scripts/local-concierge-mcp/server.mjs', { CORTEX_LOCAL_CONCIERGE_MCP_ORIGIN: origin, CORTEX_LOCAL_CONCIERGE_MCP_LEASE: handle.scoped.concierge }, async (client) => {
    await client.callTool({ name: 'call_direct_number_from_user_message', arguments: {}, _meta: meta });
    const conciergeCall = hostCalls.find((entry) => entry.path === '/api/local-concierge/mcp')!;
    assert.equal(conciergeCall.headers['x-cortex-local-concierge-token'], credentials.concierge.token, 'Concierge sends the running turn’s token');
  });
  await withMcp('scripts/cortex-mcp/server.mjs', {
    CORTEX_CAPABILITY_ORIGIN: origin,
    CORTEX_BROWSER_CAPABILITY: 'browser-capability',
    CORTEX_CAPABILITY: 'host-capability',
    CORTEX_CAPABILITY_SESSION_ID: 'thread-c',
    CORTEX_BROWSER_AGENT_ACTIONS: '[]',
    CORTEX_CODEX_LEASE: handle.scoped.cortex,
  }, async (client) => {
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(tools.includes('session_usage'), 'a leased cortex MCP lists turn-authorized tools');
    await client.callTool({ name: 'session_usage', arguments: { scope: 'session' }, _meta: meta });
    const usage = hostCalls.find((entry) => entry.path.startsWith('/api/session/usage-self'))!;
    assert.equal(usage.headers['x-cortex-turn-id'], 'cortex-turn-c2', 'the cortex MCP names the running Cortex turn');
    const stale = await client.callTool({ name: 'session_usage', arguments: { scope: 'session' }, _meta: staleMeta }).catch((error: Error) => ({ isError: true, error }));
    assert.equal((stale as { isError?: boolean }).isError, true, 'a stale provider turn is refused before any host call');
    assert.equal(hostCalls.filter((entry) => entry.path.startsWith('/api/session/usage-self')).length, 1);
  });
} finally {
  await new Promise<void>((resolve) => host.close(() => resolve()));
}
clearCodexProviderTurn('thread-c', 'cortex-turn-c2');
releaseCodexSessionLease('thread-c');
assert.equal(resolveCodexAppApprovalReference(reference), null, 'a released lease resolves nothing');

// A lease belongs to processes: a replacement spawned with it survives the old one's exit.
const shared = codexSessionLeaseHandle('thread-r');
recordCodexProviderTurn('thread-r', 'pt-r', 'cortex-turn-r');
retainCodexSessionLease(shared.token);
retainCodexSessionLease(shared.token);
releaseCodexSessionLeaseProcess(shared.token);
assert.equal(resolveCodexLeaseTurn({ lease: shared.token, threadId: 'thread-r', providerTurnId: 'pt-r' }), 'cortex-turn-r', 'one live process keeps the lease');
assert.deepEqual(codexSessionLeaseHandle('thread-r'), shared, 'the next turn gets the live process’s lease');
releaseCodexSessionLeaseProcess(shared.token);
assert.equal(resolveCodexLeaseTurn({ lease: shared.token, threadId: 'thread-r', providerTurnId: 'pt-r' }), null, 'the last process exit ends the lease');
assert.notEqual(codexSessionLeaseHandle('thread-r').token, shared.token);
clearCodexProviderTurn('thread-r', 'cortex-turn-r');
releaseCodexSessionLease('thread-r');

console.log('Codex session lease verification passed.');

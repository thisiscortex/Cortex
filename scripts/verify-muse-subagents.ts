#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-muse-subagents-'));
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_META_MODEL_API = '1';
process.env.MUSE_BIN = path.join(root, 'fake-muse');
const log = path.join(root, 'requests.jsonl');
process.env.MUSE_SUBAGENT_TEST_LOG = log;
const parentId = '11111111-1111-4111-8111-111111111111';
const agentId = '22222222-2222-4222-8222-222222222222';
const childId = '33333333-3333-4333-8333-333333333333';
const otherId = '44444444-4444-4444-8444-444444444444';
const cwd = path.join(root, 'workspace');
fs.mkdirSync(cwd);

try {
  const { createMuseCodeProjection, appendMuseCodeProjection } = await import('../lib/meta-model-api/muse-code-projection');
  const { listMuseSubagents } = await import('../lib/meta-model-api/muse-code-subagents');
  const { listSubagents, readSubagentConversation } = await import('../lib/subagents');
  const { SUBAGENT_SUPPORT, isSubagentProvider } = await import('../lib/subagent-support');
  const { ENGINE_KINDS } = await import('../lib/engines/types');
  const { cwdToSlug } = await import('../lib/sessions');
  const { GET: registryRoute } = await import('../app/api/session/[slug]/[sessionId]/subagents/route');
  const { GET: pageRoute } = await import('../app/api/session/[slug]/[sessionId]/subagents/[agentId]/page/route');
  const slug = cwdToSlug(cwd);
  const file = createMuseCodeProjection(parentId, cwd);
  const activity = { type: 'SubAgentActivity', kind: 'started', agent_thread_id: agentId, agent_path: '/root/research', child_session_id: childId, objective: 'Read the fixture.' };
  appendMuseCodeProjection(file, 'response_item', { item: activity });
  appendMuseCodeProjection(file, 'response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'x'.repeat(2_000_000) }] });
  assert.deepEqual(Object.keys(SUBAGENT_SUPPORT).sort(), [...ENGINE_KINDS].sort());
  assert(isSubagentProvider('meta'));
  assert(!isSubagentProvider('local'));
  assert(!isSubagentProvider('__proto__'));
  assert.equal(SUBAGENT_SUPPORT.meta.inheritedContext, false);
  assert.equal(listSubagents('meta', slug, parentId)[0]?.childSessionId, childId);
  assert.equal(listSubagents('meta', slug, parentId)[0]?.status, 'running');
  assert.equal(listSubagents('meta', slug, parentId)[0]?.label, 'research');
  assert.throws(() => listSubagents('meta', 'wrong-workspace', parentId));

  // Directly measure registry file reads: unchanged polls must not rescan the
  // two-megabyte parent. The small origin marker is deliberately revalidated.
  const readSync = fs.readSync;
  let bytesRead = 0;
  fs.readSync = ((...args: any[]) => {
    const count = (readSync as (...args: any[]) => number)(...args);
    bytesRead += count;
    return count;
  }) as typeof fs.readSync;
  try {
    for (let index = 0; index < 10; index++) listMuseSubagents(file, parentId);
    assert(bytesRead <= 10 * 4096, `Unchanged polls rescanned ${bytesRead} bytes`);
    bytesRead = 0;
    appendMuseCodeProjection(file, 'response_item', { item: { ...activity, kind: 'completed', summary: 'Done '.repeat(150) } });
    assert.equal(listMuseSubagents(file, parentId)[0]?.resultPreview?.length, 600);
    assert(bytesRead < 10_000, `An append reread ${bytesRead} bytes`);
  } finally { fs.readSync = readSync; }
  assert.equal(fs.existsSync(log), false, 'Registry polling must never start Muse');
  await assert.rejects(readSubagentConversation('meta', slug, parentId, childId), { status: 404 });
  await assert.rejects(readSubagentConversation('meta', slug, parentId, otherId), { status: 404 });
  await assert.rejects(readSubagentConversation('meta', slug, parentId, '../outside'), { status: 404 });
  const unavailable = await pageRoute(new Request('http://localhost/subagents/page?provider=meta'), { params: Promise.resolve({ slug, sessionId: parentId, agentId }) });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');

  const childItems = [
    { itemId: 'task', kind: 'userMessage', text: 'Read the fixture.' },
    { itemId: 'note', kind: 'agentMessage', text: 'I will inspect the workspace.' },
    { itemId: 'reason', kind: 'reasoning', summary: ['Inspect before answering.'] },
    { itemId: 'tool', kind: 'toolCall', callId: 'tool-1', tool: 'bash', args: '{"command":"pwd"}' },
    { itemId: 'answer', kind: 'agentMessage', text: 'Child finished.' },
  ];
  fs.writeFileSync(process.env.MUSE_BIN!, `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  if (!request.id) return;
  fs.appendFileSync(process.env.MUSE_SUBAGENT_TEST_LOG, JSON.stringify(request) + '\\n');
  const result = request.method === 'initialize'
    ? { serverInfo: { name: 'muse', version: 'fixture' }, schema: { fingerprint: 'fixture', version: 1 }, sessionDurability: 'durable', museHome: '/tmp/muse-fixture' }
    : { session: { sessionId: ${JSON.stringify(childId)}, workspaceRoot: ${JSON.stringify(cwd)}, status: 'idle', activeTurnId: null }, history: { mode: 'inline', items: ${JSON.stringify(childItems)}, snapshot: null }, pendingRequests: [], viewCursor: '5' };
  setTimeout(() => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n'), 25);
});
`, { mode: 0o700 });
  const [child, sameChild] = await Promise.all([
    readSubagentConversation('meta', slug, parentId, agentId),
    readSubagentConversation('meta', slug, parentId, agentId),
  ]);
  assert.deepEqual(child, sameChild);
  assert.equal(child.messages[1]?.phase, 'commentary');
  assert.equal(child.messages.find((message) => message.thinking)?.thinking, 'Inspect before answering.');
  assert.equal(child.messages.find((message) => message.toolUses)?.toolUses?.[0]?.name, 'bash');
  assert.equal(child.messages.at(-1)?.text, 'Child finished.');
  assert.equal(child.messages.at(-1)?.phase, 'final_answer');
  assert.equal(child.activeTurn, false);
  assert.equal(child.revision, '5');
  const reads = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((request) => request.method === 'session/read');
  assert.equal(reads().length, 1, 'Simultaneous child reads must be coalesced');
  assert.equal(reads()[0].params.sessionId, childId);
  assert.equal(reads()[0].params.excludeItems, false);
  await readSubagentConversation('meta', slug, parentId, agentId);
  assert.equal(reads().length, 1, 'Paging/search reuse the bounded completed-child cache');
  const params = Promise.resolve({ slug, sessionId: parentId, agentId });
  const list = await registryRoute(new Request('http://localhost/subagents?provider=meta'), { params });
  assert.equal(list.status, 200);
  assert.equal((await list.json()).subagents[0].status, 'completed');
  const page = await pageRoute(new Request('http://localhost/subagents/page?provider=meta&q=Child%20finished'), { params });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal((await page.json()).messages.length, 1);
  const unlisted = await pageRoute(new Request('http://localhost/subagents/page?provider=meta'), { params: Promise.resolve({ slug, sessionId: parentId, agentId: otherId }) });
  assert.equal(unlisted.status, 404);
  assert.equal(reads().length, 1, 'An unlisted child must not trigger a provider read');

  // Rebuilds replace the inode, including removals: cached authorization may
  // never survive the disappearance of a parent binding.
  const header = fs.readFileSync(file, 'utf8').split('\n')[0] + '\n';
  fs.writeFileSync(`${file}.replacement`, header);
  fs.renameSync(`${file}.replacement`, file);
  assert.deepEqual(listSubagents('meta', slug, parentId), []);
  await assert.rejects(readSubagentConversation('meta', slug, parentId, agentId), { status: 404 });
  const partial = JSON.stringify({ type: 'response_item', payload: { item: activity } });
  fs.appendFileSync(file, partial.slice(0, 70));
  assert.deepEqual(listMuseSubagents(file, parentId), []);
  fs.appendFileSync(file, partial.slice(70) + '\n');
  assert.equal(listMuseSubagents(file, parentId)[0]?.id, agentId);
  fs.appendFileSync(file, '{"type":"response_item","payload":{"text":"' + 'x'.repeat(600_000));
  assert.equal(listMuseSubagents(file, parentId)[0]?.id, agentId);
  for (let index = 0; index < 10; index++) {
    fs.appendFileSync(file, 'x'.repeat(60_000));
    assert.equal(listMuseSubagents(file, parentId)[0]?.id, agentId);
  }
  fs.appendFileSync(file, '"}}\n');
  const unicode = Buffer.from(JSON.stringify({ type: 'response_item', payload: { item: { ...activity, agent_path: '/root/recherche-é' } } }) + '\n');
  const split = unicode.indexOf(Buffer.from('é')) + 1;
  fs.appendFileSync(file, unicode.subarray(0, split));
  listMuseSubagents(file, parentId);
  fs.appendFileSync(file, unicode.subarray(split));
  assert.equal(listMuseSubagents(file, parentId)[0]?.label, 'recherche-é', 'Partial UTF-8 must survive the append cursor');
  appendMuseCodeProjection(file, 'event_msg', { type: 'turn_aborted' });
  assert.equal(listMuseSubagents(file, parentId)[0]?.status, 'interrupted');
  appendMuseCodeProjection(file, 'response_item', { item: activity });
  assert.equal(listMuseSubagents(file, parentId)[0]?.status, 'interrupted', 'A duplicate start may not undo a terminal record');
  appendMuseCodeProjection(file, 'response_item', { item: { ...activity, revision: 3 } });
  assert.equal(listMuseSubagents(file, parentId)[0]?.status, 'running', 'A newer native revision can represent a follow-up');
  appendMuseCodeProjection(file, 'response_item', { item: { ...activity, kind: 'failed', status: 'interrupted', revision: 4 } });
  appendMuseCodeProjection(file, 'response_item', { item: { ...activity, revision: 3 } });
  assert.equal(listMuseSubagents(file, parentId)[0]?.status, 'interrupted', 'Native cancellation and revision order survive reload');
  const apiKeyFile = createMuseCodeProjection(otherId, cwd);
  fs.writeFileSync(apiKeyFile, fs.readFileSync(apiKeyFile, 'utf8').replace('cortex-muse-code', 'codex'));
  assert.deepEqual(listSubagents('meta', slug, otherId), []);
  await assert.rejects(readSubagentConversation('meta', slug, otherId, agentId), { status: 404 });
  console.log('Muse sub-agent registry, bounded reads, parent authorization and routes passed.');
} finally {
  const { closeMuseCodeHosts } = await import('../lib/meta-model-api/muse-code-host');
  await closeMuseCodeHosts();
  fs.rmSync(root, { recursive: true, force: true });
}

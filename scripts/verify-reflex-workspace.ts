// Cortex Reflex workspace: name validation, prompts, store round-trip and the
// creation order (stimulus + action first, settings last and told both ids).
// State points at a temp directory before any lib module loads.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reflex-workspace-'));
process.env.CORTEX_PROJECT_DIR = root;
const baseDir = path.join(root, 'folders');

const roles = await import('../lib/reflex-workspace/roles');
const store = await import('../lib/reflex-workspace/store');
const { parseSessionStream } = await import('../lib/reflex-workspace/new-session');
const { createReflexWorkspace } = await import('../lib/reflex-workspace/create');

let passed = 0;
const check = (name: string, run: () => void | Promise<void>) => Promise.resolve(run()).then(() => { passed += 1; console.log(`ok - ${name}`); });

await check('name validation', () => {
  assert.equal(roles.normalizeReflexWorkspaceName('  my   flow '), 'my flow');
  for (const bad of ['', '   ', 'a/b', 'a\\b', '..', 'x'.repeat(49), 'a\u0000b', 'a:b', null, 42]) {
    assert.throws(() => roles.normalizeReflexWorkspaceName(bad), roles.ReflexWorkspaceError, String(bad));
  }
  assert.equal(roles.reflexWorkspaceLabel('invoices'), 'reflex invoices');
  assert.equal(roles.reflexWorkspaceFolderName('my flow'), 'reflex-my-flow');
});

await check('folder is required', async () => {
  await assert.rejects(createReflexWorkspace({ origin: 'http://localhost:1', provider: 'codex', name: 'NoFolder' } as never), /Choose a folder/);
});

await check('settings prompt carries both ids and the tools', () => {
  const prompt = roles.buildSettingsPrompt({
    name: 'n', provider: 'codex', folder: '/f',
    action: { sessionId: 'ACTION-ID-1', slug: 's' }, stimulus: { sessionId: 'STIMULUS-ID-1', slug: 's' },
  });
  for (const needle of ['ACTION-ID-1', 'STIMULUS-ID-1', 'cortex_reflex_status', 'cortex_reflex_webhook', 'cortex_reflex_test', 'STIMULUS.md', 'launchd', 'schtasks', 'Cortex schedule', 'cortex_reflex_event_set', 'one question at a time', 'Done: sent', 'Failed: <reason>']) {
    assert.ok(prompt.includes(needle), needle);
  }
  assert.ok(!roles.buildPrimingPrompt('stimulus', 'n').includes('cortex_reflex'));
  assert.match(roles.buildPrimingPrompt('stimulus', 'n'), /first message only/);
  assert.match(roles.buildStimulusFile({ name: 'n', provider: 'codex', action: { sessionId: 'a', slug: 's' } }), /## Final reply[\s\S]*never "ready"[\s\S]*Done: sent/);
});

await check('stream parsing', () => {
  const ok = parseSessionStream('{"type":"session_identified","sessionId":"a"}\nnot json\n{"type":"done","sessionId":"b","slug":"s"}\n');
  assert.deepEqual(ok, { completed: true, sessionId: 'b', slug: 's' });
  assert.equal(parseSessionStream('{"type":"error","error":"boom"}').error, 'boom');
  assert.equal(parseSessionStream('').completed, false);
});

await check('store round-trip drops malformed records', () => {
  const file = path.join(root, 'ws.json');
  const ref = (id: string) => ({ sessionId: id, slug: 'slug' });
  const record = { id: 'w1', name: 'One', provider: 'claude' as const, cwd: '/x', slug: 'slug', createdAt: new Date().toISOString(), sessions: { settings: ref('s1'), stimulus: ref('s2'), action: ref('s3') } };
  store.addReflexWorkspace(record, file);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.workspaces.push({ id: 'bad', name: 'x', provider: 'meta' });
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.equal(store.readReflexWorkspaces(file).length, 1);
  assert.equal(store.findReflexWorkspaceByName('ONE', file)?.id, 'w1');
  assert.deepEqual(store.reflexRoleEntries(store.readReflexWorkspaces(file)).map((e) => `${e.role}:${e.sessionId}`), ['settings:s1', 'stimulus:s2', 'action:s3']);
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(store.readReflexWorkspaces(file), []);
});

type Call = { method: string; url: string; body: any };
const calls: Call[] = [];
let counter = 0;
let signedIn = ['codex'];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = String(input);
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method: init.method ?? 'GET', url, body });
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  if (url.includes('/api/bot/auto-reply-default')) return json({ active: signedIn });
  if (url.includes('/api/session/new')) {
    counter += 1;
    return new Response(`{"type":"done","sessionId":"sess-${counter}","slug":"proj-slug"}\n`, { status: 200 });
  }
  if (url.includes('/api/session/title-pending')) return json({ pending: [], titles: {} });
  return json({});
}) as typeof fetch;

await check('creation order and linking', async () => {
  const record = await createReflexWorkspace({ origin: 'http://localhost:1', baseDir, provider: 'codex', name: 'Invoices' });
  const created = calls.filter((call) => call.url.includes('/api/session/new'));
  assert.equal(created.length, 3);
  const last = created[2].body.message as string;
  assert.ok(last.includes(record.sessions.stimulus.sessionId) && last.includes(record.sessions.action.sessionId), 'settings prompt has both ids');
  assert.ok(!created[0].body.message.includes('You are the Settings session'), 'priming sessions are not the settings one');
  assert.equal(record.sessions.settings.sessionId, 'sess-3');
  assert.ok(created.every((call) => call.body.cwd === record.cwd && call.body.cwd.startsWith(baseDir)));
  assert.ok(fs.existsSync(record.cwd));
  const stimulusFile = fs.readFileSync(path.join(record.cwd, 'STIMULUS.md'), 'utf8');
  assert.ok(stimulusFile.includes(record.sessions.action.sessionId) && stimulusFile.includes('Not configured yet'));
  assert.ok(created[2].body.message.includes(path.join(record.cwd, 'STIMULUS.md')));
  assert.equal(store.readReflexWorkspaces().length, 1);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const names = calls.filter((call) => call.method === 'PUT' && call.url.includes('/name')).map((call) => call.body.name);
  assert.ok(names.includes('reflex Invoices'));
  assert.deepEqual(names.filter((name) => name !== 'reflex Invoices').sort(), ['Action', 'Settings', 'Stimulus']);
});

await check('duplicate, signed-out and bad provider create nothing', async () => {
  const before = calls.filter((call) => call.url.includes('/api/session/new')).length;
  await assert.rejects(createReflexWorkspace({ origin: 'http://localhost:1', baseDir, provider: 'codex', name: 'invoices' }), /already exists/);
  signedIn = [];
  await assert.rejects(createReflexWorkspace({ origin: 'http://localhost:1', baseDir, provider: 'codex', name: 'Other' }), /not signed in/);
  await assert.rejects(createReflexWorkspace({ origin: 'http://localhost:1', baseDir, provider: 'meta', name: 'Other' }), /Claude, Codex or Local/);
  assert.equal(calls.filter((call) => call.url.includes('/api/session/new')).length, before);
});

await check('a failed settings turn saves no record', async () => {
  signedIn = ['codex'];
  const failing = globalThis.fetch;
  let newCalls = 0;
  globalThis.fetch = (async (input: any, init: any) => {
    if (String(input).includes('/api/session/new') && ++newCalls === 3) return new Response('{"error":"quota"}', { status: 500 });
    return failing(input, init);
  }) as typeof fetch;
  await assert.rejects(createReflexWorkspace({ origin: 'http://localhost:1', baseDir, provider: 'codex', name: 'Broken' }), /quota/);
  globalThis.fetch = failing;
  assert.equal(store.findReflexWorkspaceByName('Broken'), undefined);
});

globalThis.fetch = realFetch;
fs.rmSync(root, { recursive: true, force: true });
console.log(`${passed} checks passed`);

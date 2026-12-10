#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const fixture = path.join(path.dirname(scriptPath), 'fixtures', 'subagents');
const codexParent = '11111111-1111-4111-8111-111111111111';
const claudeParent = '44444444-4444-4444-8444-444444444444';
const foregroundParent = '66666666-6666-4666-8666-666666666666';
const codexChildren = [
  ['alpha', '22222222-2222-4222-8222-222222222222'],
  ['beta', '33333333-3333-4333-8333-333333333333'],
] as const;
const grandchild = '55555555-5555-4555-8555-555555555555';
const abortedParent = '77777777-7777-4777-8777-777777777777';
const rerunParent = '99999999-9999-4999-8999-999999999999';

function cssZIndex(source: string, selector: string): number {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(source)?.[1];
  const value = Number(/z-index:\s*(\d+)/.exec(block ?? '')?.[1]);
  assert.ok(Number.isFinite(value), `${selector} must declare a numeric z-index`);
  return value;
}

async function verify() {
  const liveShapes = JSON.parse(fs.readFileSync(path.join(fixture, 'codex', 'app-server-shapes.json'), 'utf8')) as Array<{ itemType?: string; keys?: string[] }>;
  assert.ok(liveShapes.some((shape) => shape.itemType === 'subAgentActivity' && shape.keys?.includes('agentThreadId')));
  assert.ok(liveShapes.some((shape) => shape.itemType === 'collabAgentToolCall' && shape.keys?.includes('tool')));
  const { normalizeCodexTranscriptLines } = await import('../lib/session-transcripts/codex-parser');
  const { getEngine } = await import('../lib/engines');
  const { readCliSession } = await import('../lib/sessions');
  const { listSubagents, pageSubagentConversation, readSubagentConversation } = await import('../lib/subagents');
  const { buildSessionTranscriptExport, renderSessionTranscriptMarkdown } = await import('../lib/session-export');
  const { parentSubagentAnswerFallbacks } = await import('../components/subagents/parentSubagentPresentation');
  const lines = fs.readFileSync(path.join(fixture, 'codex', 'parent.jsonl'), 'utf8').trim().split('\n');
  const parsed = normalizeCodexTranscriptLines(lines);
  const failed = normalizeCodexTranscriptLines([JSON.stringify({ type: 'event_msg', timestamp: '2026-09-25T00:02:00Z', payload: {
    type: 'item_completed', item: { type: 'SubAgentActivity', kind: 'failed', agent_thread_id: codexChildren[0][1], agent_path: '/root/alpha' },
  } })]);
  assert.equal(failed.messages[0]?.subagentEvent?.kind, 'failed');
  assert.equal(parsed.messages.some((message) => message.text.includes('Message Type:')), false);
  assert.equal(JSON.stringify(parsed.messages).includes('gAAAA'), false);
  assert.equal(parsed.messages.findLast((message) => message.subagentEvent?.result)?.subagentEvent?.result, 'beta done');
  const slug = '-tmp-subagent-fixture';
  const codex = getEngine('codex').readSession(slug, codexParent);
  assert.deepEqual(codex.messages.map((message) => message.subagentEvent?.kind).filter(Boolean), parsed.messages.map((message) => message.subagentEvent?.kind).filter(Boolean));
  assert.equal(getEngine('codex').listProjects().some((project) => project.sessions.some((session) => codexChildren.some(([, id]) => id === session.sessionId) || session.sessionId === grandchild)), false);
  const codexAgents = listSubagents('codex', slug, codexParent);
  assert.equal(codexAgents.length, 2);
  assert.deepEqual(codexAgents.map((agent) => agent.status), ['completed', 'completed']);
  assert.deepEqual(codexAgents.map((agent) => agent.resultPreview), ['alpha done', 'beta done']);
  const fallbackMessages = [
    { role: 'user' as const, text: 'delegate' },
    { role: 'assistant' as const, text: 'Working', phase: 'commentary' },
    { role: 'assistant' as const, text: '', subagentEvent: { kind: 'spawned' as const, agentId: codexChildren[0][1], text: '/root/alpha · started' } },
    { role: 'assistant' as const, text: '', subagentEvent: { kind: 'waiting' as const, agentId: '', text: 'Waiting for sub-agents…' } },
    { role: 'assistant' as const, text: '', subagentEvent: { kind: 'completed' as const, agentId: codexChildren[0][1], text: '/root/alpha · completed', result: 'alpha done' } },
  ];
  const fallback = parentSubagentAnswerFallbacks(fallbackMessages, []);
  assert.equal(fallback.size, 1, 'one completed child supplies one missing parent answer');
  assert.equal(fallback.get(4)?.text, 'alpha done');
  assert.equal(fallback.get(4)?.phase, 'final_answer');
  assert.equal(parentSubagentAnswerFallbacks([
    ...fallbackMessages.slice(0, 4),
    { role: 'assistant' as const, text: '', subagentEvent: { kind: 'completed' as const, agentId: codexChildren[0][1], text: '/root/alpha · completed' } },
  ], codexAgents).size, 0, 'a child registry preview is never misattributed as the parent answer');
  assert.equal(parentSubagentAnswerFallbacks([
    ...fallbackMessages,
    { role: 'assistant' as const, text: 'Parent answer', phase: 'final_answer' },
  ], codexAgents).size, 0, 'a real parent answer always wins over the child fallback');

  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { NextIntlClientProvider } = await import('next-intl');
  const { SubagentTree } = await import('../components/subagents/SubagentTree');
  const messages = JSON.parse(fs.readFileSync(path.join(path.dirname(scriptPath), '..', 'messages', 'en.json'), 'utf8'));
  const tree = renderToStaticMarkup(React.createElement(NextIntlClientProvider, {
    locale: 'en', messages, onError: () => {},
    children: React.createElement(SubagentTree, { agents: codexAgents, onView: () => {} }),
  }));
  assert.equal((tree.match(/<button/g) || []).length, codexAgents.length, 'the compact registry renders exactly one row per child');
  assert.match(tree, /<details/, 'the child rows stay collapsed behind one compact header control');
  assert.match(tree, /<summary/, 'the compact header control remains keyboard accessible');
  assert.doesNotMatch(tree, /\/root\//, 'internal agent paths stay out of the compact registry');
  assert.equal((tree.match(new RegExp(`title="${messages.chat.viewSubagentConversation}"`, 'g')) || []).length, codexAgents.length, 'every compact row advertises the activity action');
  const sourceRoot = path.join(path.dirname(scriptPath), '..');
  const treeSource = fs.readFileSync(path.join(sourceRoot, 'components', 'subagents', 'SubagentTree.tsx'), 'utf8');
  const shellSource = fs.readFileSync(path.join(sourceRoot, 'components', 'chat', 'ChatShell.tsx'), 'utf8');
  const settingsSource = fs.readFileSync(path.join(sourceRoot, 'components', 'SettingsModal.tsx'), 'utf8');
  const globalStyles = fs.readFileSync(path.join(sourceRoot, 'app', 'globals.css'), 'utf8');
  const subagentStyles = fs.readFileSync(path.join(sourceRoot, 'components', 'subagents', 'subagents.module.css'), 'utf8');
  const backgroundTaskStyles = fs.readFileSync(path.join(sourceRoot, 'components', 'background-tasks', 'background-tasks.module.css'), 'utf8');
  assert.match(treeSource, /onClick=\{\(\) => \{[^}]*onView\(agent\); \}\}/, 'clicking a compact row closes the popover and selects that exact child');
  assert.match(shellSource, /headerActions=\{subagents\.length \|\| headerActions[\s\S]*?<SubagentTree agents=\{subagents\} onView=\{setSelectedSubagent\} \/>/, 'the parent chat keeps the compact registry inside the existing header action row');
  assert.match(shellSource, /<SubagentDrawer agent=\{currentSubagent\}/, 'a selected child opens the read-only conversation drawer');
  assert.match(settingsSource, /className="about-overlay"/, 'Settings keeps the app overlay boundary');
  assert.ok(
    cssZIndex(globalStyles, '.about-overlay') > Math.max(
      cssZIndex(subagentStyles, '.tree'),
      cssZIndex(subagentStyles, '.drawer'),
      cssZIndex(backgroundTaskStyles, '.root'),
    ),
    'Settings must cover the Team drawer and the Team and Background header controls',
  );
  assert.equal(listSubagents('codex', slug, abortedParent)[0]?.status, 'interrupted');
  const rerun = listSubagents('codex', slug, rerunParent)[0];
  assert.equal(rerun?.status, 'running', 'a finished child that a later turn sends new work to is running again');
  assert.equal(rerun?.startedAt, '2026-09-25T00:04:21Z', 'a rerun child times its new run, not the first one');
  assert.equal(rerun?.completedAt, undefined, 'a rerun child drops the previous run\'s completion');
  assert.equal(getEngine('codex').readSession(slug, abortedParent).messages.at(-1)?.phase, 'turn_interrupted', 'an aborted parent persists a visible terminal notice');
  assert.equal((await readSubagentConversation('codex', slug, codexParent, codexChildren[0][1])).messages[0].subagentEvent?.kind, 'new_task');
  assert.deepEqual(listSubagents('codex', slug, codexChildren[0][1]).map((agent) => agent.id), [grandchild]);
  assert.equal((await readSubagentConversation('codex', slug, codexChildren[0][1], grandchild)).messages.at(-1)?.text, 'grandchild done');
  await assert.rejects(() => readSubagentConversation('codex', slug, codexParent, grandchild));
  assert.equal((await readSubagentConversation('codex', slug, codexParent, codexChildren[0][1], true)).messages[0].role, 'user');
  await assert.rejects(() => readSubagentConversation('codex', slug, codexParent, codexParent));
  await assert.rejects(() => readSubagentConversation('codex', slug, codexParent, '../../etc/passwd'));

  const claudePath = path.join(os.homedir(), '.claude', 'projects', slug, `${claudeParent}.jsonl`);
  const claude = readCliSession(claudePath);
  assert.equal(claude.messages.filter((message) => message.role === 'user').length, 1);
  assert.equal(claude.messages.filter((message) => message.subagentEvent?.text.startsWith('Sub-agent') && message.subagentEvent.kind === 'completed').length, 2);
  assert.equal(claude.messages.filter((message) => message.subagentEvent?.text.startsWith('Background task')).length, 1);
  const claudeAgents = listSubagents('claude', slug, claudeParent);
  assert.equal(claudeAgents.length, 2);
  assert.deepEqual(claudeAgents.map((agent) => agent.status), ['completed', 'completed']);
  assert.deepEqual(claudeAgents.map((agent) => agent.resultPreview), ['alpha done', 'beta done']);
  assert.equal((await readSubagentConversation('claude', slug, claudeParent, 'alpha')).messages.at(-1)?.text, 'alpha done');
  await assert.rejects(() => readSubagentConversation('claude', slug, claudeParent, '../alpha'));
  const foreground = readCliSession(path.join(os.homedir(), '.claude', 'projects', slug, `${foregroundParent}.jsonl`));
  assert.equal(foreground.messages.filter((message) => message.subagentEvent?.kind === 'completed').length, 1);
  const foregroundAgent = listSubagents('claude', slug, foregroundParent)[0];
  assert.equal(foregroundAgent.status, 'completed');
  assert.equal(foregroundAgent.resultPreview, 'FOREGROUND');
  const longConversation = { title: null, messages: Array.from({ length: 450 }, (_, index) => ({ role: 'assistant' as const, text: `message ${index}` })) };
  const newest = pageSubagentConversation(longConversation, null, '');
  const older = pageSubagentConversation(longConversation, newest.page.nextBefore, '');
  assert.deepEqual([newest.messages.length, newest.page.nextBefore, older.messages.length, older.page.nextBefore], [200, 250, 200, 50]);
  assert.equal(pageSubagentConversation(longConversation, null, 'message 449').messages.length, 1);

  const exportDoc = buildSessionTranscriptExport({ conversation: { ...codex, subagents: codexAgents }, provider: 'codex', projectSlug: slug, sessionId: codexParent });
  assert.equal(exportDoc.turns[0].events.filter((event) => event.type === 'final_answer').length, 1);
  assert.equal(exportDoc.turns[0].events.some((event) => event.text?.includes('Message Type:')), false);
  assert.match(renderSessionTranscriptMarkdown(exportDoc), /## Sub-agents/);
  const url = 'https://example.com/a?token=secret",{"next":true}';
  const urlDoc = buildSessionTranscriptExport({ conversation: { title: null, messages: [{ role: 'user', text: 'go' }, { role: 'assistant', text: url }] }, provider: 'codex', projectSlug: slug, sessionId: codexParent });
  assert.equal(urlDoc.turns[0].events.at(-1)?.text, 'https://example.com/a?token=%5BREDACTED%5D",{"next":true}');
  console.log('Sub-agent transcript verifier passed.');
}

if (process.env.SUBAGENT_VERIFY_CHILD === '1') {
  await verify();
} else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-subagent-'));
  const home = path.join(root, 'home');
  const codexDir = path.join(root, 'codex', 'sessions', '2026', '09', '25');
  const claudeDir = path.join(home, '.claude', 'projects', '-tmp-subagent-fixture');
  fs.mkdirSync(codexDir, { recursive: true });
  fs.mkdirSync(claudeDir, { recursive: true });
  const copy = (from: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
  copy(path.join(fixture, 'codex', 'parent.jsonl'), path.join(codexDir, `rollout-2026-09-25T00-00-00-${codexParent}.jsonl`));
  for (const [name, id] of codexChildren) copy(path.join(fixture, 'codex', `${name}.jsonl`), path.join(codexDir, `rollout-2026-09-25T00-00-01-${id}.jsonl`));
  copy(path.join(fixture, 'codex', 'grandchild.jsonl'), path.join(codexDir, `rollout-2026-09-25T00-00-02-${grandchild}.jsonl`));
  copy(path.join(fixture, 'codex', 'aborted-parent.jsonl'), path.join(codexDir, `rollout-2026-09-25T00-00-03-${abortedParent}.jsonl`));
  copy(path.join(fixture, 'codex', 'rerun-parent.jsonl'), path.join(codexDir, `rollout-2026-09-25T00-00-04-${rerunParent}.jsonl`));
  copy(path.join(fixture, 'claude', 'parent.jsonl'), path.join(claudeDir, `${claudeParent}.jsonl`));
  copy(path.join(fixture, 'claude', 'foreground-parent.jsonl'), path.join(claudeDir, `${foregroundParent}.jsonl`));
  for (const suffix of ['jsonl', 'meta.json']) copy(path.join(fixture, 'claude', `agent-foreground.${suffix}`), path.join(claudeDir, foregroundParent, 'subagents', `agent-foreground.${suffix}`));
  for (const name of ['alpha', 'beta']) {
    for (const suffix of ['jsonl', 'meta.json']) copy(path.join(fixture, 'claude', `agent-${name}.${suffix}`), path.join(claudeDir, claudeParent, 'subagents', `agent-${name}.${suffix}`));
  }
  try {
    const result = spawnSync(process.execPath, [scriptPath], { env: {
      ...process.env,
      HOME: home,
      CORTEX_DATA_DIR: path.join(root, 'cortex-state'),
      CORTEX_SESSION_CATALOG_TEST_MODE: '1',
      CORTEX_SESSION_CATALOG_TEST_ROOT: root,
      SUBAGENT_VERIFY_CHILD: '1',
    }, encoding: 'utf8' });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) process.exitCode = result.status || 1;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

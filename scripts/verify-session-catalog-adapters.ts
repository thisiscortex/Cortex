import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  scanAntigravityCliCatalogProjects,
  scanAntigravityCatalogProjects,
  scanAntigravityImportedCatalogProjects,
  scanClaudeCatalogProjects,
  scanCodexCatalogProjects,
  scanGrokCatalogProjects,
  scanKimiCatalogProjects,
} from '../lib/session-catalog/adapters';
import { catalogFileMemoSizeForTest } from '../lib/session-catalog/file-memo';
import { createHash } from 'node:crypto';
import { sessionCatalogProviderHome } from '../lib/session-catalog/provider-home';
import { invalidateCodexThreadNames } from '../lib/engines/codex-thread-names';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-catalog-adapters-'));
try {
  const priorMode = process.env.CORTEX_SESSION_CATALOG_TEST_MODE;
  const priorRoot = process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;
  process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
  process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = root;
  assert.equal(sessionCatalogProviderHome('codex'), path.join(fs.realpathSync(root), 'codex', 'sessions'));
  process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = fs.realpathSync(os.tmpdir());
  assert.throws(() => sessionCatalogProviderHome('codex'), /dedicated child/);
  if (priorMode === undefined) delete process.env.CORTEX_SESSION_CATALOG_TEST_MODE;
  else process.env.CORTEX_SESSION_CATALOG_TEST_MODE = priorMode;
  if (priorRoot === undefined) delete process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;
  else process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = priorRoot;

  const claudeRoot = path.join(root, 'claude-projects');
  for (let index = 0; index < 121; index += 1) {
    const project = path.join(claudeRoot, `-fixture-project-${index}`);
    fs.mkdirSync(project, { recursive: true });
    const id = `claude-${String(index).padStart(4, '0')}`;
    fs.writeFileSync(path.join(project, `${id}.jsonl`), `${JSON.stringify({ type: 'custom-title', customTitle: `Claude title ${index}` })}\n`);
  }
  const claudeGoalEval = path.join(claudeRoot, '-fixture-state--goal-eval');
  fs.mkdirSync(claudeGoalEval, { recursive: true });
  fs.writeFileSync(path.join(claudeGoalEval, 'claude-goal-eval.jsonl'), `${JSON.stringify({ type: 'custom-title', customTitle: 'Internal eval' })}\n`);
  const claude = scanClaudeCatalogProjects(claudeRoot);
  assert.equal(claude.complete, true);
  assert.equal(claude.projects.length, 121, 'catalog scanner must not inherit the legacy 120-project cap');
  assert.equal(claude.projects.reduce((total, project) => total + project.sessions.length, 0), 121);

  const codexRoot = path.join(root, 'codex-home', 'sessions');
  for (let index = 0; index < 1_002; index += 1) {
    const id = `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
    const dir = path.join(codexRoot, '2026', String(index % 12 + 1).padStart(2, '0'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `rollout-${id}.jsonl`), [
      JSON.stringify({ type: 'turn_context', payload: { session_id: id, cwd: `/fixture/catalog/${index}`, model: 'fixture' } }),
      JSON.stringify({ type: 'response_item', payload: { role: 'user', content: `Codex title ${index}` } }),
    ].join('\n') + '\n');
  }
  const duplicateCodexId = '00000000-0000-4000-8000-000000000000';
  const duplicateCodexPath = path.join(codexRoot, '2026', '12', 'rollout-duplicate-copy.jsonl');
  fs.writeFileSync(duplicateCodexPath, [
    JSON.stringify({ type: 'turn_context', payload: { session_id: duplicateCodexId, cwd: '/fixture/catalog/0', model: 'fixture' } }),
    JSON.stringify({ type: 'response_item', payload: { role: 'user', content: 'Newer duplicate title' } }),
  ].join('\n') + '\n');
  fs.utimesSync(duplicateCodexPath, new Date(2_000_000_000_000), new Date(2_000_000_000_000));
  const goalEvalCodexId = '00000000-0000-4000-8000-0000000fffff';
  fs.writeFileSync(path.join(codexRoot, '2026', '01', `rollout-${goalEvalCodexId}.jsonl`), [
    JSON.stringify({ type: 'session_meta', payload: { id: goalEvalCodexId, cwd: '/fixture/state/.goal-eval' } }),
    JSON.stringify({ type: 'response_item', payload: { role: 'user', content: 'You extract durable long-term memory' } }),
  ].join('\n') + '\n');
  const codex = scanCodexCatalogProjects(codexRoot, 'codex');
  assert.equal(codex.complete, true);
  assert.equal(codex.projects.reduce((total, project) => total + project.sessions.length, 0), 1_002, 'catalog scanner must not inherit the legacy 500-rollout cap');
  assert.equal(codex.projects.flatMap((project) => project.sessions).filter((session) => session.sessionId === duplicateCodexId).length, 1,
    'catalog scanner must collapse repeated files for one canonical provider session');
  assert(codex.projects.some((project) => project.sessions.some((session) => session.sessionId === duplicateCodexId && session.title === 'Newer duplicate title')),
    'catalog scanner must retain the newest duplicate metadata');
  assert(codex.projects.some((project) => project.sessions.some((session) => session.title === 'Codex title 1001')));
  assert(!codex.projects.some((project) => project.label === '.goal-eval'), 'catalog scanner must hide internal .goal-eval rollouts');

  fs.writeFileSync(path.join(codexRoot, '2026', '01', 'rollout-00000000-0000-4000-8000-ffffffffffff.jsonl.zst'), 'not-zstd');
  const compressed = scanCodexCatalogProjects(codexRoot, 'codex');
  assert.equal(compressed.complete, false, 'a compressed source without bounded metadata must keep coverage partial');
  assert(compressed.projects.some((project) => project.slug === 'codex-compressed'));
  const compressedId = '00000000-0000-4000-8000-ffffffffffff';
  execFileSync('sqlite3', [path.join(root, 'codex-home', 'state_9.sqlite'), [
    'create table threads (id TEXT PRIMARY KEY, name TEXT, cwd TEXT, updated_at INTEGER, updated_at_ms INTEGER);',
    `insert into threads values ('${compressedId}', 'Compressed indexed title', '/fixture/catalog/compressed', 1700000000, 1700000000000);`,
  ].join(' ')]);
  invalidateCodexThreadNames();
  const indexedCompressed = scanCodexCatalogProjects(codexRoot, 'codex');
  assert.equal(indexedCompressed.complete, true, 'provider state metadata must qualify a compressed rollout without decompressing it');
  assert(indexedCompressed.projects.some((project) => project.slug === '-fixture-catalog-compressed'
    && project.sessions.some((session) => session.sessionId === compressedId && session.title === 'Compressed indexed title')));

  const grokRoot = path.join(root, 'grok', 'sessions');
  const grokWorkspace = path.join(grokRoot, 'workspace');
  for (let index = 0; index < 502; index += 1) {
    const dir = path.join(grokWorkspace, `grok-${index}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
      info: { id: `grok-${index}`, cwd: `/fixture/grok/${index}` },
      session_summary: `Grok title ${index}`,
      updated_at: new Date(1_700_000_000_000 + index).toISOString(),
    }));
  }
  const grok = scanGrokCatalogProjects(grokRoot);
  assert.equal(grok.complete, true);
  assert.equal(grok.projects.reduce((total, project) => total + project.sessions.length, 0), 502);

  const kimiHome = path.join(root, 'kimi');
  const kimiRoot = path.join(kimiHome, 'sessions');
  const kimiCwd = '/fixture/kimi/workspace';
  const kimiHash = createHash('md5').update(kimiCwd, 'utf8').digest('hex');
  fs.mkdirSync(path.join(kimiRoot, kimiHash), { recursive: true });
  fs.writeFileSync(path.join(kimiHome, 'kimi.json'), JSON.stringify({ work_dirs: [{ path: kimiCwd }] }));
  for (let index = 0; index < 502; index += 1) {
    const dir = path.join(kimiRoot, kimiHash, `kimi-${index}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ title: `Kimi title ${index}` }));
  }
  const kimi = scanKimiCatalogProjects(kimiRoot);
  assert.equal(kimi.complete, true);
  assert.equal(kimi.projects[0]?.sessions.length, 502);

  const agyRoot = path.join(root, 'antigravity-cli');
  const agyConversations = path.join(agyRoot, 'conversations');
  fs.mkdirSync(path.join(agyRoot, 'cache'), { recursive: true });
  fs.mkdirSync(agyConversations, { recursive: true });
  const reverse: Record<string, string> = {};
  for (let index = 0; index < 502; index += 1) {
    const id = `agy-${index}`;
    reverse[`/fixture/agy/${index}`] = id;
    fs.writeFileSync(path.join(agyConversations, `${id}.db`), 'fixture');
  }
  fs.writeFileSync(path.join(agyRoot, 'cache', 'last_conversations.json'), JSON.stringify(reverse));
  const agy = scanAntigravityCliCatalogProjects(agyConversations);
  assert.equal(agy.complete, true, 'writable CLI coverage is independent from imported desktop/IDE roots');
  assert.equal(agy.projects.reduce((total, project) => total + project.sessions.length, 0), 502);

  const importedFixture = (kind: 'agent' | 'ide') => {
    const sessionsDir = path.join(root, `antigravity-${kind}`, 'conversations');
    const brainDir = path.join(root, `antigravity-${kind}`, 'brain');
    fs.mkdirSync(sessionsDir, { recursive: true });
    for (let index = 0; index < 502; index += 1) {
      const id = `${kind}-${String(index).padStart(4, '0')}`;
      fs.writeFileSync(path.join(sessionsDir, `${id}.pb`), 'bounded-metadata-fixture');
      const logDir = path.join(brainDir, id, '.system_generated', 'logs');
      fs.mkdirSync(logDir, { recursive: true });
      fs.writeFileSync(path.join(logDir, 'transcript.jsonl'), `${JSON.stringify({
        type: 'USER_INPUT',
        cwd: `/fixture/antigravity-${kind}/${index}`,
        role: 'user',
        content: `<USER_REQUEST>Imported ${kind} title ${index}</USER_REQUEST>`,
      })}\n`);
    }
    return { sessionsDir, brainDir };
  };
  const agent = importedFixture('agent');
  const ide = importedFixture('ide');
  const importedAgent = scanAntigravityImportedCatalogProjects(agent.sessionsDir, agent.brainDir, 'agent');
  const importedIde = scanAntigravityImportedCatalogProjects(ide.sessionsDir, ide.brainDir, 'ide');
  assert.equal(importedAgent.complete, true);
  assert.equal(importedIde.complete, true);
  assert.equal(importedAgent.projects.reduce((total, project) => total + project.sessions.length, 0), 502);
  assert(importedIde.projects.some((project) => project.sessions.some((session) => session.sessionId === 'import:ide-0501'
    && session.title === 'Imported ide title 501')));
  const allAntigravity = scanAntigravityCatalogProjects({
    cliConversationsDir: agyConversations,
    agentSessionsDir: agent.sessionsDir,
    agentBrainDir: agent.brainDir,
    ideSessionsDir: ide.sessionsDir,
    ideBrainDir: ide.brainDir,
  });
  assert.equal(allAntigravity.complete, true);
  assert.equal(allAntigravity.projects.reduce((total, project) => total + project.sessions.length, 0), 1_506);

  // Per-file memo: an unchanged file is never reopened, and anything that
  // changes the file or fails to read it must not serve a stale value.
  const mutableFs = fs as unknown as { openSync: typeof fs.openSync };
  const realOpenSync = fs.openSync;
  const opened: string[] = [];
  let failOpen: string | null = null;
  mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
    const target = String(args[0]);
    if (target.endsWith('.jsonl')) opened.push(target);
    if (target === failOpen) throw Object.assign(new Error('fixture EIO'), { code: 'EIO' });
    return realOpenSync(...args);
  }) as typeof fs.openSync;
  try {
    const titleOf = (result: ReturnType<typeof scanClaudeCatalogProjects>, id: string) => (
      result.projects.flatMap((project) => project.sessions).find((session) => session.sessionId === id)?.title
    );
    const memoRoot = path.join(root, 'memo-claude');
    const memoProject = path.join(memoRoot, '-fixture-memo');
    fs.mkdirSync(memoProject, { recursive: true });
    const titled = path.join(memoProject, 'memo-titled.jsonl');
    const untitled = path.join(memoProject, 'memo-untitled.jsonl');
    fs.writeFileSync(titled, `${JSON.stringify({ type: 'custom-title', customTitle: 'First title' })}\n`);
    fs.writeFileSync(untitled, `${JSON.stringify({ type: 'system', text: 'no title here' })}\n`);
    const memoScope = `claude\0${memoRoot}`;

    assert.equal(titleOf(scanClaudeCatalogProjects(memoRoot), 'memo-titled'), 'First title');
    assert(opened.includes(titled));
    assert.equal(titleOf(scanClaudeCatalogProjects(memoRoot), 'memo-titled'), 'First title');

    // Title reads are the only repeat read of a file past the identity probe's newest three.
    const manyProject = path.join(memoRoot, '-fixture-memo-many');
    fs.mkdirSync(manyProject, { recursive: true });
    const manyFiles = Array.from({ length: 6 }, (_, index) => path.join(manyProject, `many-${index}.jsonl`));
    for (const [index, file] of manyFiles.entries()) {
      fs.writeFileSync(file, `${JSON.stringify({ type: 'custom-title', customTitle: `Many ${index}` })}\n`);
      fs.utimesSync(file, new Date(1_700_000_000_000 + index * 1000), new Date(1_700_000_000_000 + index * 1000));
    }
    scanClaudeCatalogProjects(memoRoot);
    opened.length = 0;
    scanClaudeCatalogProjects(memoRoot);
    const oldest = manyFiles.slice(0, 3);
    assert.deepEqual(opened.filter((file) => oldest.includes(file)), [], 'an unchanged transcript outside the identity probe must not be reopened');

    fs.appendFileSync(titled, `${JSON.stringify({ type: 'custom-title', customTitle: 'Renamed' })}\n`);
    assert.equal(titleOf(scanClaudeCatalogProjects(memoRoot), 'memo-titled'), 'Renamed', 'an append must invalidate the memo');

    const sameLength = path.join(memoProject, 'memo-same-length.jsonl');
    fs.writeFileSync(sameLength, `${JSON.stringify({ type: 'custom-title', customTitle: 'Title AAA' })}\n`);
    assert.equal(titleOf(scanClaudeCatalogProjects(memoRoot), 'memo-same-length'), 'Title AAA');
    const sameLengthStat = fs.statSync(sameLength);
    fs.writeFileSync(sameLength, `${JSON.stringify({ type: 'custom-title', customTitle: 'Title BBB' })}\n`);
    fs.utimesSync(sameLength, sameLengthStat.atime, sameLengthStat.mtime);
    assert.equal(titleOf(scanClaudeCatalogProjects(memoRoot), 'memo-same-length'), 'Title BBB', 'a same-size rewrite with a restored mtime must invalidate the memo');

    const flaky = path.join(manyProject, 'memo-flaky.jsonl');
    fs.writeFileSync(flaky, `${JSON.stringify({ type: 'custom-title', customTitle: 'Flaky title' })}\n`);
    fs.utimesSync(flaky, new Date(1_600_000_000_000), new Date(1_600_000_000_000));
    failOpen = flaky;
    const failed = scanClaudeCatalogProjects(memoRoot);
    failOpen = null;
    assert.equal(titleOf(failed, 'memo-flaky'), 'New Claude chat', 'an unreadable transcript keeps its row');
    assert.equal(failed.complete, true);
    assert.equal(titleOf(scanClaudeCatalogProjects(memoRoot), 'memo-flaky'), 'Flaky title', 'a failed read must not be remembered');

    const sizeBefore = catalogFileMemoSizeForTest(memoScope);
    fs.rmSync(flaky);
    scanClaudeCatalogProjects(memoRoot);
    assert.equal(catalogFileMemoSizeForTest(memoScope), sizeBefore - 1, 'a deleted transcript must leave the memo');

    const memoCodexRoot = path.join(root, 'memo-codex-home', 'sessions');
    fs.mkdirSync(memoCodexRoot, { recursive: true });
    const memoCodexId = '00000000-0000-4000-8000-00000000abcd';
    const memoCodexFile = path.join(memoCodexRoot, `rollout-${memoCodexId}.jsonl`);
    const childId = '00000000-0000-4000-8000-00000000abce';
    const childFile = path.join(memoCodexRoot, `rollout-${childId}.jsonl`);
    const codexLine = (text: string) => [
      JSON.stringify({ type: 'turn_context', payload: { session_id: memoCodexId, cwd: '/fixture/memo-codex', model: 'fixture' } }),
      JSON.stringify({ type: 'response_item', payload: { role: 'user', content: text } }),
    ].join('\n') + '\n';
    fs.writeFileSync(memoCodexFile, codexLine('Codex memo title'));
    fs.writeFileSync(childFile, `${JSON.stringify({ type: 'session_meta', payload: { id: childId, session_id: memoCodexId, cwd: '/fixture/memo-codex', thread_source: 'subagent', source: { subagent: { thread_spawn: { parent_thread_id: memoCodexId } } } } })}\n`);
    const codexRows = () => scanCodexCatalogProjects(memoCodexRoot, 'codex').projects.flatMap((project) => project.sessions);
    assert.deepEqual(codexRows().map((session) => [session.sessionId, session.title]), [[memoCodexId, 'Codex memo title']]);
    opened.length = 0;
    assert.deepEqual(codexRows().map((session) => session.title), ['Codex memo title']);
    assert.equal(opened.includes(memoCodexFile), false, 'an unchanged rollout header must not be reopened');
    assert.equal(opened.includes(childFile), false, 'an unchanged child rollout must not be reopened');
    fs.writeFileSync(memoCodexFile, codexLine('Codex memo changed title'));
    assert.deepEqual(codexRows().map((session) => session.title), ['Codex memo changed title']);
    failOpen = memoCodexFile;
    fs.appendFileSync(memoCodexFile, '\n');
    const failedCodex = scanCodexCatalogProjects(memoCodexRoot, 'codex');
    failOpen = null;
    assert.equal(failedCodex.complete, false, 'an unreadable rollout still reports incomplete coverage');
    assert.deepEqual(codexRows().map((session) => session.title), ['Codex memo changed title'], 'a failed header read must not be remembered');
  } finally {
    mutableFs.openSync = realOpenSync;
  }
  console.log('Session catalog adapter verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

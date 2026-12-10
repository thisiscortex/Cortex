import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  deleteSessionDisplayName,
  displayNameStoreReadCountForTest,
  normalizeDisplayName,
  readProviderDisplayNames,
  readSessionDisplayName,
  resetDisplayNameCacheForTest,
  pruneDeletedProjectDisplayNames,
  setProjectDisplayName,
  setSessionDisplayName,
} from '@/lib/display-names';
import { readProviderCatalogProjects } from '@/lib/session-catalog/adapters';
import { cwdToSlug } from '@/lib/sessions';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-display-names-'));
const file = path.join(root, 'display-names.json');

try {
  assert.equal(normalizeDisplayName('  Client work  '), 'Client work');
  assert.equal(normalizeDisplayName('  '), null);
  assert.throws(() => normalizeDisplayName('bad\nname'));
  assert.throws(() => normalizeDisplayName('x'.repeat(121)));

  setProjectDisplayName('claude', '-work-client', 'Client work', file);
  setSessionDisplayName('claude', '-work-client', 's1', 'Kickoff', file);
  setProjectDisplayName('codex', '-work-client', 'Codex client', file);
  assert.deepEqual(readProviderDisplayNames('claude', file), {
    projects: { '-work-client': 'Client work' },
    sessions: { '-work-client\0s1': 'Kickoff' },
  });
  assert.deepEqual(readProviderDisplayNames('codex', file).projects, { '-work-client': 'Codex client' });

  resetDisplayNameCacheForTest();
  assert.equal(readSessionDisplayName('claude', '-work-client', 's1', file), 'Kickoff');
  assert.equal(readSessionDisplayName('claude', '-work-client', 's1', file), 'Kickoff');
  assert.equal(displayNameStoreReadCountForTest(file), 1, 'unchanged reads reuse the parsed store');
  setSessionDisplayName('claude', '-work-client', 's1', 'Updated kickoff', file);
  assert.equal(readSessionDisplayName('claude', '-work-client', 's1', file), 'Updated kickoff');
  assert.equal(displayNameStoreReadCountForTest(file), 2, 'module writes invalidate the cache');

  deleteSessionDisplayName('claude', '-work-client', 's1', file);
  assert.deepEqual(readProviderDisplayNames('claude', file).sessions, {});
  setSessionDisplayName('claude', '-work-client', 's2', 'Review', file);
  setSessionDisplayName('claude', '-work-client', 'stale', 'Stale', file);
  pruneDeletedProjectDisplayNames('claude', '-work-client', ['s2'], true, file);
  assert.deepEqual(readProviderDisplayNames('claude', file), { projects: {}, sessions: {} });
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  fs.writeFileSync(file, '{broken');
  assert.deepEqual(readProviderDisplayNames('claude', file), { projects: {}, sessions: {} });

  const cwd = '/fixture/my-client-project';
  const slug = cwdToSlug(cwd);
  const catalogRoot = path.join(root, 'catalog');
  const projectDir = path.join(catalogRoot, 'claude', 'projects', slug);
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'session.jsonl'), [
    JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'Hello' } }),
    JSON.stringify({ type: 'ai-title', aiTitle: 'Generated session', sessionId: 'session' }),
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(projectDir, 'newest.jsonl'), `${JSON.stringify({
    type: 'ai-title', aiTitle: 'Newest without cwd', sessionId: 'newest',
  })}\n`);
  fs.utimesSync(path.join(projectDir, 'newest.jsonl'), new Date(2_000_000_000_000), new Date(2_000_000_000_000));
  setProjectDisplayName('claude', slug, 'Client alias', file);
  setSessionDisplayName('claude', slug, 'session', 'Session alias', file);
  process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
  process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = catalogRoot;
  const catalog = readProviderCatalogProjects('claude', file);
  assert.equal(catalog.projects[0]?.label, 'Client alias');
  assert.equal(catalog.projects[0]?.derivedLabel, 'my-client-project');
  assert.equal(catalog.projects[0]?.sessions.length, 2, 'one project label covers every session row');
  const aliasedSession = catalog.projects[0]?.sessions.find((session) => session.sessionId === 'session');
  assert.equal(aliasedSession?.title, 'Session alias');
  assert.equal(aliasedSession?.derivedTitle, 'Generated session');
  console.log('display names: ok');
} finally {
  delete process.env.CORTEX_SESSION_CATALOG_TEST_MODE;
  delete process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;
  fs.rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { disambiguateProjectLabels, projectLabelForCwd } from '@/lib/project-label';
import { readProviderCatalogProjects } from '@/lib/session-catalog/adapters';
import { codexProjectForCwd } from '@/lib/engines/codex-project';
import { claudeProjectIdentity, cwdToSlug } from '@/lib/sessions';
import { isCortexBuilderWorkspaceProject, projectMatchesCwd } from '@/components/session-workspace/ProjectGroup';

const labels = (...cwds: Array<string | undefined>) => disambiguateProjectLabels(
  cwds.map((cwd) => ({ label: cwd ? projectLabelForCwd(cwd) : 'Chat', cwd }))).map((project) => project.label);

assert.equal(projectLabelForCwd('/Users/me/Projects/claude-session/'), 'claude-session');
assert.equal(projectLabelForCwd('C:\\work\\app'), 'app');
assert.equal(projectLabelForCwd('/'), '/');
assert.deepEqual(labels('/x/one', '/x/two'), ['one', 'two'], 'a unique name stays short');
assert.deepEqual(labels('/a/app', '/b/app', '/c/lib'), ['a/app', 'b/app', 'lib'], 'only clashing names gain a parent');
assert.deepEqual(labels('/w/a/app', '/w/b/app', '/x/b/app'), ['a/app', 'w/b/app', 'x/b/app'], 'each name gains only the parents it needs');
assert.deepEqual(labels(undefined, '/x/Chat'), ['Chat', 'x/Chat'], 'a directoryless name is kept and still clashes');
assert.deepEqual(labels(undefined, undefined), ['Chat', 'Chat'], 'directoryless names cannot be told apart');

assert.equal(codexProjectForCwd('/Users/me/Projects/app').label, 'app');
assert.equal(codexProjectForCwd('/Users/me/Projects/app').slug, '-Users-me-Projects-app', 'the identity must not change with the name');

const slug = (cwd: string) => cwdToSlug(cwd);
assert.deepEqual(claudeProjectIdentity(`-Users-me-Library-Application-Support-Claude-scratch-workspaces-${'11111111-1111-1111-1111-111111111111-'.repeat(2)}scratch-2026-01-01-abc`, []), { label: 'Claude / No folder' });
assert.deepEqual(claudeProjectIdentity('-no-such-root-my-cool-app', []), { label: 'no-such-root-my-cool-app' }, 'an unresolved slug must not invent a folder name');

const project = (cwd: string, label = projectLabelForCwd(cwd)) => ({ slug: slug(cwd), label, derivedLabel: label, sessions: [] });
assert.equal(projectMatchesCwd(project('/a/app'), '/a/app/'), true);
assert.equal(projectMatchesCwd(project('/a/app'), '/b/app'), false, 'a shared name must not match another directory');
assert.equal(projectMatchesCwd(project('/a/app', 'Renamed'), '/a/app'), true, 'a rename must not change the match');
assert.equal(projectMatchesCwd({ slug: 'sidebar-folder:1', label: 'Mine', derivedLabel: '/a/app', sessions: [] }, '/a/app'), true);
assert.equal(isCortexBuilderWorkspaceProject(project('/Users/me/CortexDev/Cortex-AI')), true, 'a short name must keep the Builder badge');
assert.equal(isCortexBuilderWorkspaceProject(project('/Users/me/Other/Cortex-AI')), false);
assert.equal(isCortexBuilderWorkspaceProject({ slug: 'sidebar-folder:1', label: 'Mine', derivedLabel: '/me/CortexDev/Callbot', sessions: [] }), true);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-project-labels-'));
try {
  process.env.CORTEX_SESSION_CATALOG_TEST_MODE = '1';
  process.env.CORTEX_SESSION_CATALOG_TEST_ROOT = path.join(root, 'catalog');
  for (const cwd of ['/fixture/a/app', '/fixture/b/app', '/fixture/c/lib']) {
    const dir = path.join(root, 'catalog', 'claude', 'projects', slug(cwd));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'session.jsonl'), `${JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'Hello' } })}\n`);
  }
  const catalog = readProviderCatalogProjects('claude', path.join(root, 'display-names.json')).projects;
  assert.deepEqual(catalog.map((entry) => entry.label).sort(), ['a/app', 'b/app', 'lib']);
  assert.equal(catalog.some((entry) => 'cwd' in entry), false, 'the directory must stay out of catalog projects');
  console.log('Project label verification passed.');
} finally {
  delete process.env.CORTEX_SESSION_CATALOG_TEST_MODE;
  delete process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;
  fs.rmSync(root, { recursive: true, force: true });
}

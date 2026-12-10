import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error isolated Bun verifier mocks only provider data.
import { mock } from 'bun:test';

const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-project-tag-tools-'));
const previousState = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = stateRoot;
delete process.env.ELECTRON_SESSION_OPEN_URL; // no desktop: refresh must stay best effort.

try {
  mock.module('../lib/engines', () => ({ getEngine: () => ({ listProjects: () => [{ slug: 'proj-a', label: 'A', sessions: [] }] }) }));
  const { validateCortexTool, CortexToolError } = await import('../lib/cortex-tools/contract');
  const { mutateProjectTags } = await import('../lib/cortex-tools/project-tags');

  const invalid = (tool: string, args: Record<string, unknown>) => {
    try { validateCortexTool({ tool, arguments: args }); } catch (error) { return error instanceof CortexToolError; }
    return false;
  };
  assert.ok(invalid('project_appearance_set', { provider: 'codex', slug: 'proj-a' }), 'needs color or tagId');
  assert.ok(invalid('project_appearance_set', { provider: 'codex', slug: 'proj-a', color: 'red' }), 'color must be hex');
  assert.ok(invalid('project_tag_create', { name: 'X' }), 'create needs color');
  assert.ok(invalid('project_tag_update', { tagId: 'tag:work' }), 'update needs a change');
  assert.ok(invalid('project_tag_list', { provider: 'codex' }), 'provider and slug together');
  assert.ok(invalid('project_tag_create', { name: 'X', color: null }), 'null color only clears a folder');
  validateCortexTool({ tool: 'project_appearance_set', arguments: { provider: 'codex', slug: 'proj-a', color: null, tagId: null } });

  const created: any = await mutateProjectTags('project_tag_create', { name: 'Clients', color: '#AABBCC' });
  assert.equal(created.tag.name, 'Clients'); assert.equal(created.tag.color, '#aabbcc');
  assert.equal(created.refreshed, false, 'no desktop does not fail the write');
  const tagId = created.tag.id as string;

  const renamed: any = await mutateProjectTags('project_tag_update', { tagId, name: 'Customers', color: '#112233' });
  assert.deepEqual([renamed.tag.name, renamed.tag.color], ['Customers', '#112233']);
  await assert.rejects(() => mutateProjectTags('project_tag_update', { tagId: 'tag:missing', name: 'Z' }), (e: any) => e.status === 404);
  await assert.rejects(() => mutateProjectTags('project_tag_create', { name: 'customers', color: '#000000' }), (e: any) => e.status === 409, 'duplicate name');

  const set: any = await mutateProjectTags('project_appearance_set', { provider: 'codex', slug: 'proj-a', color: '#FF0000', tagId });
  assert.deepEqual(set.assignment, { tagId, color: '#ff0000' });
  const listed: any = await mutateProjectTags('project_tag_list', { provider: 'codex', slug: 'proj-a' });
  assert.deepEqual(listed.assignment, { tagId, color: '#ff0000' });
  assert.equal(listed.tags.find((tag: any) => tag.id === tagId).folderCount, 1);
  await assert.rejects(() => mutateProjectTags('project_appearance_set', { provider: 'codex', slug: 'nope', color: '#ff0000' }), (e: any) => e.status === 404);

  const cleared: any = await mutateProjectTags('project_appearance_set', { provider: 'codex', slug: 'proj-a', color: null });
  assert.deepEqual(cleared.assignment, { tagId }, 'null clears only the color');
  await mutateProjectTags('project_tag_delete', { tagId });
  const after: any = await mutateProjectTags('project_tag_list', { provider: 'codex', slug: 'proj-a' });
  assert.equal(after.assignment, null, 'deleting a tag untags its folders');
  // Font size shares the isolated state dir; it must persist and survive without a desktop.
  const { controlFontSize } = await import('../lib/cortex-tools/font-size');
  assert.ok(invalid('font_size_set', { size: 'huge' }), 'size is an enum');
  assert.deepEqual(await controlFontSize('font_size_get', {}), { size: 'large', fontScale: 1.08, options: ['small', 'large', 'larger'] });
  assert.deepEqual(await controlFontSize('font_size_set', { size: 'larger' }), { size: 'larger', fontScale: 1.3, applied: false });
  assert.equal((await controlFontSize('font_size_get', {}) as any).size, 'larger', 'persisted');
  console.log('verify:project-tag-tools passed');
} finally {
  if (previousState === undefined) delete process.env.CORTEX_PROJECT_DIR; else process.env.CORTEX_PROJECT_DIR = previousState;
  fs.rmSync(stateRoot, { recursive: true, force: true });
}

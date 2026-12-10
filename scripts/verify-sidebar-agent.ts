import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
// @ts-expect-error isolated Bun verifier mocks only provider data.
import { mock } from 'bun:test';
import { handleSidebarAgentCommand } from '../components/session-workspace/sidebarAgent';
import { groupSidebarProjects, parseSidebarFolderStore } from '../components/session-workspace/sidebarFolders';
import { validateCortexTool } from '../lib/cortex-tools/contract';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-sidebar-agent-'));
const storage = new Map<string, string>();
let writes = 0;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { writes++; storage.set(key, value); },
} });
const projects = [{ slug: 'source', label: 'Source', sessions: [{ sessionId: 'session', title: 'Session', mtime: 1 }] }, { slug: 'target', label: 'Target', sessions: [] }];
const reads: string[] = [], drafts: any[] = [];
mock.module('../lib/engines', () => ({ getEngine: () => ({
  listProjects: () => projects,
  readSession: (slug: string, id: string) => { reads.push(`${slug}:${id}`); if (slug !== 'source' || id !== 'session') throw new Error('Session unavailable'); return { messages: [], cwd: directory }; },
  getProjectDirectory: () => directory,
}) }));
const { controlSidebar } = await import('../lib/cortex-tools/sidebar');
const { openSessionDraft } = await import('../lib/cortex-tools/session-draft');
const { createSessionOpenHost } = await import('../electron/session-open-main.js');
const { createSidebarAgent } = await import('../electron/sidebar-agent-main.js');
const ipc = new EventEmitter();
const mainFrame = {};
const contents: any = { mainFrame, isDestroyed: () => false, send: (_channel: string, { id, command }: any) => {
  // A foreign window and subframe must not be allowed to forge the write receipt.
  ipc.emit('sidebar-agent:result', { sender: {}, senderFrame: mainFrame }, id, { ok: true, forged: true });
  ipc.emit('sidebar-agent:result', { sender: contents, senderFrame: {} }, id, { ok: true, forged: true });
  let result;
  try { result = handleSidebarAgentCommand(command); } catch (error) { result = { ok: false, error: (error as Error).message }; }
  ipc.emit('sidebar-agent:result', { sender: contents, senderFrame: mainFrame }, id, result);
} };
const agent = createSidebarAgent({ ipcMain: ipc, getMainWindow: () => ({ webContents: contents }) });
const host = createSessionOpenHost({ openWorkspace: async () => {}, openPopup: async () => {}, openDraft: async (target: unknown) => { drafts.push(target); }, sidebar: (command: unknown) => agent.request(command), env: { NODE_ENV: 'test' } });
const bridge = await host.start();
const oldUrl = process.env.ELECTRON_SESSION_OPEN_URL, oldToken = process.env.ELECTRON_SESSION_OPEN_TOKEN;
process.env.ELECTRON_SESSION_OPEN_URL = bridge.url; process.env.ELECTRON_SESSION_OPEN_TOKEN = bridge.token;
const call = (tool: string, args: Record<string, unknown>) => { const value = validateCortexTool({ tool, arguments: args }); return controlSidebar(value.tool, value.args); };
try {
  for (const provider of ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']) validateCortexTool({ tool: 'folder_list', arguments: { provider } });
  for (const [tool, args] of [['folder_create', { provider: 'codex' }], ['session_move', { provider: 'codex', slug: 'source' }], ['folder_list', { provider: 'web' }], ['folder_list', { provider: 'codex', limit: 101 }], ['session_draft_open', { provider: 'codex', cwd: directory, folderId: 'source' }]]) {
    assert.throws(() => validateCortexTool({ tool, arguments: args }));
  }
  const denied = await fetch(`${bridge.url}/sidebar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(denied.status, 403);
  const cwd = path.join(directory, 'created');
  const created: any = await call('folder_create', { provider: 'codex', cwd, name: 'My folder' });
  assert.equal(writes, 1, 'named folder registration must persist atomically');
  assert.equal(created.createdOnDisk, true); assert.ok(fs.statSync(cwd).isDirectory());
  assert.equal(created.folder.label, 'My folder'); assert.ok(!created.forged);
  const folderId = created.folder.id;
  const repeated: any = await call('folder_create', { provider: 'codex', cwd });
  assert.equal(repeated.folder.id, folderId); assert.equal(repeated.createdOnDisk, false);
  const paged: any[] = [];
  for (let offset = 0; offset < 3; offset++) { const result = await call('folder_list', { provider: 'codex', offset, limit: 1 }); paged.push(...result.folders as any[]); assert.equal(result.total, 3); }
  assert.deepEqual(paged.map(folder => folder.id), [folderId, 'source', 'target']);
  const moved: any = await call('session_move', { provider: 'codex', slug: 'source', conversationId: 'session', folderId });
  assert.equal(moved.workingDirectoryChanged, false); assert.equal(moved.folderId, folderId);
  const read = () => parseSidebarFolderStore(storage.get('cortex.sidebar-folders') || null).providers.codex!;
  const grouped = groupSidebarProjects(projects, read());
  assert.equal((grouped.find(project => project.slug === folderId)!.sessions[0] as any).originSlug, 'source');
  assert.deepEqual(projects[0].sessions, [{ sessionId: 'session', title: 'Session', mtime: 1 }]);
  await openSessionDraft({ provider: 'codex', folderId });
  assert.deepEqual(drafts.at(-1), { provider: 'codex', draft: true, cwd, sidebarFolderId: folderId });
  await openSessionDraft({ provider: 'codex', folderId: 'target' });
  assert.equal(drafts.at(-1).cwd, directory);
  await assert.rejects(() => openSessionDraft({ provider: 'codex', cwd: 'relative' }), /absolute/);
  await call('folder_rename', { provider: 'codex', folderId, name: 'Renamed' }); assert.equal(read().folders[0].label, 'Renamed');
  await call('folder_remove', { provider: 'codex', folderId });
  assert.equal(read().folders.length, 0); assert.equal(read().placements.length, 0); assert.ok(fs.existsSync(cwd));
  await assert.rejects(() => call('session_move', { provider: 'codex', slug: 'source', conversationId: 'session', folderId }), /does not exist/);
  await assert.rejects(() => call('folder_remove', { provider: 'codex', folderId: 'source' }), /Only custom/);
  await assert.rejects(() => call('folder_create', { provider: 'codex', cwd: path.join(directory, 'absent', 'child') }), /parent must exist/);
  await assert.rejects(() => controlSidebar('folder_create', { provider: 'codex', cwd: path.join(directory, 'ended') }, () => false), /turn ended/);
  assert.equal(fs.existsSync(path.join(directory, 'ended')), false);
  assert.ok(reads.includes('source:session'));
  process.env.ELECTRON_SESSION_OPEN_TOKEN = '0'.repeat(64);
  await assert.rejects(() => call('folder_list', { provider: 'codex' }), /did not confirm/);
  console.log('Sidebar MCP verification passed: private host, sender/frame binding, seven providers, paging, directory creation, exact grouping, draft target, rename/remove, failure and authority checks.');
} finally {
  host.dispose(); agent.dispose(); fs.rmSync(directory, { recursive: true, force: true });
  if (oldUrl === undefined) delete process.env.ELECTRON_SESSION_OPEN_URL; else process.env.ELECTRON_SESSION_OPEN_URL = oldUrl;
  if (oldToken === undefined) delete process.env.ELECTRON_SESSION_OPEN_TOKEN; else process.env.ELECTRON_SESSION_OPEN_TOKEN = oldToken;
}

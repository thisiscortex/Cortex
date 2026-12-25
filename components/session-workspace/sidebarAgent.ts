import type { EngineKind } from '@/lib/engines/types';
import { EMPTY_FOLDER_STATE, parseSidebarFolderStore } from './sidebarFolders';
import { getChatHudMainBridge } from '@/lib/chat-hud';
import { refreshProjectTags } from '../project-tags/useProjectTags';
import { registerSidebarFolder, renameSidebarFolder, removeSidebarFolder, moveSidebarSession, sidebarFolderForSession } from './hooks/useSidebarFolders';

const providers: readonly EngineKind[] = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'];
const text = (value: unknown): value is string => typeof value === 'string' && !!value && value.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value);

/** Runs synchronously against the same storage owner as drag/drop. No transcript writes. */
export function handleSidebarAgentCommand(command: Record<string, unknown>): Record<string, unknown> {
  // Folder colors and tags live in the server store; the MCP only asks this window to reread them.
  // Font size is stored in server settings; the root coordinator listens for this event and applies it.
  if (command.action === 'apply_font_scale') {
    if (typeof command.fontScale !== 'number') throw new Error('Invalid font scale.');
    window.dispatchEvent(new CustomEvent('cortex:font-scale', { detail: command.fontScale }));
    return { ok: true };
  }
  if (command.action === 'open_jarvis_live') {
    const open = getChatHudMainBridge()?.openJarvisLive;
    if (!open) throw new Error('Jarvis Live needs the Cortex desktop app window.');
    // No chat voice to return to, so it opens as it does from the shortcut.
    void open(null).catch((error) => console.error('[jarvis-live] open failed:', error));
    return { ok: true };
  }
  if (command.action === 'refresh_tags') { refreshProjectTags(); return { ok: true }; }
  const provider = command.provider as EngineKind;
  if (!providers.includes(provider)) throw new Error('Invalid provider.');
  const read = () => parseSidebarFolderStore(localStorage.getItem('cortex.sidebar-folders')).providers[provider] || EMPTY_FOLDER_STATE;
  const state = read();
  if (command.action === 'list') {
    const offset = Number(command.offset), limit = Number(command.limit);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid page.');
    return { ok: true, folders: state.folders.slice(offset, offset + limit).map(folder => ({ ...folder, kind: 'sidebar' })), total: state.folders.length };
  }
  if (command.action === 'create') {
    if (!text(command.cwd)) throw new Error('Invalid working folder.');
    if (command.name !== undefined && command.name !== '' && (!text(command.name) || command.name.length > 120)) throw new Error('Invalid name.');
    const id = registerSidebarFolder(provider, command.cwd, typeof command.name === 'string' ? command.name : undefined);
    return { ok: true, folder: read().folders.find(folder => folder.id === id) };
  }
  if (!text(command.folderId)) throw new Error('Invalid folder id.');
  const folderId = command.folderId;
  if (folderId.startsWith('sidebar-folder:') && !state.folders.some(folder => folder.id === folderId)) throw new Error('Sidebar folder does not exist.');
  if (command.action === 'resolve') return { ok: true, folder: state.folders.find(folder => folder.id === folderId) };
  if (command.action === 'move') {
    if (!text(command.slug) || !text(command.sessionId)) throw new Error('Invalid session identity.');
    moveSidebarSession(provider, command.slug, command.sessionId, folderId);
    const actual = sidebarFolderForSession(provider, command.slug, command.sessionId) || command.slug;
    if (actual !== folderId) throw new Error('Sidebar placement readback failed.');
    return { ok: true, folderId: actual };
  }
  if (!folderId.startsWith('sidebar-folder:')) throw new Error('Only custom sidebar folders can be renamed or removed here.');
  if (command.action === 'rename') {
    if (typeof command.name !== 'string' || command.name.length > 120 || /[\x00-\x1f\x7f]/.test(command.name)) throw new Error('Invalid name.');
    renameSidebarFolder(provider, folderId, command.name);
    return { ok: true, folder: read().folders.find(folder => folder.id === folderId) };
  }
  if (command.action === 'remove') {
    removeSidebarFolder(provider, folderId);
    return { ok: true, removed: !read().folders.some(folder => folder.id === folderId), directoryDeleted: false };
  }
  throw new Error('Unknown sidebar action.');
}

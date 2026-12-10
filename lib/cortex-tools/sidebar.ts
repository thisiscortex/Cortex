import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import { CortexToolError, type CortexToolArguments } from './contract';

/** Uses the same private desktop host/token as session opening, never a public renderer endpoint. */
export async function requestSidebarCommand(command: Record<string, unknown>): Promise<Record<string, unknown>> {
  const raw = process.env.ELECTRON_SESSION_OPEN_URL;
  const token = process.env.ELECTRON_SESSION_OPEN_TOKEN;
  if (!raw || !token || !/^[a-f0-9]{64}$/.test(token)) throw new CortexToolError('desktop_required', 'Sidebar control requires the Cortex desktop workspace.', 409);
  const url = new URL(raw);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new CortexToolError('desktop_required', 'The private desktop bridge is unavailable.', 409);
  }
  let response: Response;
  try {
    response = await fetch(`${url.origin}/sidebar`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(command) });
  } catch { throw new CortexToolError('sidebar_outcome_unknown', 'The sidebar receipt is unavailable. Do not retry a mutation automatically.', 503); }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || typeof result.ok !== 'boolean') throw new CortexToolError('sidebar_outcome_unknown', 'The desktop did not confirm the sidebar outcome. Do not retry a mutation automatically.', 503);
  if (!result.ok) throw new CortexToolError('sidebar_rejected', typeof result.error === 'string' ? result.error : 'Sidebar operation rejected.', 409);
  return result;
}

export async function controlSidebar(tool: string, args: CortexToolArguments, isActive = () => true): Promise<Record<string, unknown>> {
  const provider = args.provider as EngineKind;
  const engine = getEngine(provider);
  if (tool === 'folder_list') {
    const offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 50);
    const custom = await requestSidebarCommand({ action: 'list', provider, offset, limit });
    const totalCustom = Number(custom.total);
    const native = engine.listProjects();
    const folders = [...custom.folders as unknown[], ...native.slice(Math.max(0, offset - totalCustom), Math.max(0, offset - totalCustom) + limit - (custom.folders as unknown[]).length)
      .map(project => ({ id: project.slug, label: project.label, kind: 'project' }))];
    return { provider, folders, offset, total: totalCustom + native.length, nextOffset: offset + folders.length < totalCustom + native.length ? offset + folders.length : null };
  }
  if (tool === 'folder_create') {
    const cwd = String(args.cwd);
    if (!path.isAbsolute(cwd)) throw new CortexToolError('invalid_arguments', 'cwd must be an absolute directory.');
    // Check that the workspace can answer before touching the filesystem.
    await requestSidebarCommand({ action: 'list', provider, offset: 0, limit: 1 });
    if (!isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
    let createdOnDisk = false;
    try { fs.mkdirSync(cwd); createdOnDisk = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !fs.statSync(cwd).isDirectory()) throw new CortexToolError('folder_create_failed', 'Cannot create the requested directory; its parent must exist.', 400); }
    try {
      return { provider, cwd, createdOnDisk, ...await requestSidebarCommand({ action: 'create', provider, cwd, ...(args.name ? { name: args.name } : {}) }) };
    } catch (error) {
      if (createdOnDisk) throw new CortexToolError('folder_registration_unknown', 'The directory was created, but sidebar registration was not confirmed. Inspect folder_list before retrying.', 503);
      throw error;
    }
  }
  if (tool === 'session_move') {
    const slug = String(args.slug), sessionId = String(args.conversationId), folderId = String(args.folderId);
    engine.readSession(slug, sessionId); // Preserve provider/lock read gates.
    const projects = engine.listProjects();
    if (!projects.some(project => project.slug === slug && project.sessions.some(session => session.sessionId === sessionId))) throw new CortexToolError('session_not_found', 'The exact session is not in the provider catalog.', 404);
    if (projects.filter(project => project.sessions.some(session => session.sessionId === sessionId)).length > 1) throw new CortexToolError('ambiguous_session', 'Duplicate session IDs cannot be regrouped safely.', 409);
    const target = projects.find(project => project.slug === folderId);
    if (!folderId.startsWith('sidebar-folder:') && !target) throw new CortexToolError('folder_not_found', 'The target project does not exist.', 404);
    if (target?.sessions.some(session => session.sessionId === sessionId && target.slug !== slug)) throw new CortexToolError('ambiguous_session', 'The target contains a duplicate session ID.', 409);
    return { provider, slug, conversationId: sessionId, workingDirectoryChanged: false,
      ...await requestSidebarCommand({ action: 'move', provider, slug, sessionId, folderId }) };
  }
  if (!['folder_rename', 'folder_remove'].includes(tool)) throw new CortexToolError('unknown_tool', 'Unknown sidebar tool.', 404);
  return { provider, ...await requestSidebarCommand({ action: tool === 'folder_rename' ? 'rename' : 'remove', provider, folderId: args.folderId, ...(args.name !== undefined ? { name: args.name } : {}) }) };
}

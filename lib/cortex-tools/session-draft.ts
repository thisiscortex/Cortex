import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '@/lib/engines';
import { requestSidebarCommand } from './sidebar';
import type { EngineKind } from '@/lib/engines/types';
import { requestSessionDraftOpen, SessionOpenBridgeError } from '@/lib/session-open/bridge';
import { CortexToolError, type CortexToolArguments } from './contract';

export async function openSessionDraft(args: CortexToolArguments) {
  let cwd = typeof args.cwd === 'string' ? args.cwd : undefined;
  const sidebarFolderId = typeof args.folderId === 'string' ? args.folderId : undefined;
  if (sidebarFolderId) {
    if (sidebarFolderId.startsWith('sidebar-folder:')) {
      const result = await requestSidebarCommand({ action: 'resolve', provider: args.provider, folderId: sidebarFolderId });
      cwd = String((result.folder as { cwd: string }).cwd);
    } else {
      const engine = getEngine(args.provider as EngineKind);
      if (!engine.listProjects().some(project => project.slug === sidebarFolderId)) throw new CortexToolError('folder_not_found', 'The target project does not exist.', 404);
      cwd = engine.getProjectDirectory?.(sidebarFolderId) || undefined;
      if (!cwd) throw new CortexToolError('draft_cwd_unavailable', 'Cannot resolve the project working directory.', 404);
    }
  }
  if (cwd && !path.isAbsolute(cwd)) throw new CortexToolError('invalid_arguments', 'cwd must be an absolute directory.');
  if (cwd) {
    let directory = false;
    try { directory = fs.statSync(cwd).isDirectory(); } catch { /* Missing is reported below. */ }
    if (!directory) throw new CortexToolError('draft_cwd_unavailable', 'The requested draft working directory does not exist.', 404);
  }
  try {
    await requestSessionDraftOpen({ provider: args.provider as EngineKind, draft: true, ...(cwd ? { cwd } : {}), ...(sidebarFolderId ? { sidebarFolderId } : {}), surface: 'workspace' });
    return { state: 'accepted', surface: 'workspace', target: { provider: args.provider, draft: true, ...(cwd ? { cwd } : {}), ...(sidebarFolderId ? { sidebarFolderId } : {}) } };
  } catch (error) {
    const code = error instanceof SessionOpenBridgeError ? error.code : 'session_draft_open_failed';
    const status = error instanceof SessionOpenBridgeError ? error.status : 503;
    throw new CortexToolError(code, error instanceof Error ? error.message : 'The session draft open request failed.', status);
  }
}

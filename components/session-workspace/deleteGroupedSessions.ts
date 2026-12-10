import type { Project } from '@/lib/types';
import type { Provider } from './types';
import { sessionProjectSlug, type SidebarProject } from './sidebarFolders';

/** The catalog project a folder stands in for, with the rows moved to other sidebar groups. */
export interface FolderNativeProject { slug: string; keepSessionIds: readonly string[] }

/** Delete exactly the visible members, retaining each canonical source slug. */
export async function deleteGroupedSessions(project: Project, provider: Provider, onDeleted: (slug: string, sessionId: string) => void) {
  const failures: string[] = [];
  for (const session of project.sessions) {
    const slug = sessionProjectSlug(project, session);
    try {
      const response = await fetch(`/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(session.sessionId)}?provider=${provider}`, { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not delete the session.');
      onDeleted(slug, session.sessionId);
    } catch (error) { failures.push(error instanceof Error ? error.message : 'Could not delete the session.'); }
  }
  return failures;
}

/**
 * A folder also owns native rows that are not loaded, so only the server can delete
 * them all. The project goes first because it refuses atomically while a turn runs.
 */
async function deleteSidebarFolder(project: SidebarProject, provider: Provider, onDeleted: (slug: string, sessionId: string) => void, native?: FolderNativeProject) {
  const nativeResult = native ? await deleteNativeProject(native.slug, provider, native.keepSessionIds) : null;
  for (const sessionId of nativeResult?.deletedSessionIds ?? []) onDeleted(native!.slug, sessionId);
  const moved = project.sessions.filter(session => !native || sessionProjectSlug(project, session) !== native.slug);
  const failures = [...nativeResult?.failures ?? [], ...await deleteGroupedSessions({ ...project, sessions: moved }, provider, onDeleted)];
  return { groupDeleted: failures.length === 0 && (nativeResult?.groupDeleted ?? true), deletedSessionIds: undefined, failures };
}

export async function deleteSidebarProject(project: SidebarProject, provider: Provider, onDeleted: (slug: string, sessionId: string) => void, folderNative?: FolderNativeProject) {
  // A grouped native project (rows dragged in or out) still owns its catalog project, so it deletes like a folder.
  if (project.sidebarFolder || (project.sidebarGrouped && folderNative)) return deleteSidebarFolder(project, provider, onDeleted, folderNative);
  if (project.sidebarGrouped) return { groupDeleted: false, deletedSessionIds: undefined, failures: await deleteGroupedSessions(project, provider, onDeleted) };
  return deleteNativeProject(project.slug, provider);
}

async function deleteNativeProject(slug: string, provider: Provider, keepSessionIds: readonly string[] = []) {
  const response = await fetch(`/api/projects/${encodeURIComponent(slug)}?provider=${provider}`, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: 'delete-project-sessions', ...(keepSessionIds.length ? { keepSessionIds } : {}) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not delete the folder.');
  const failures: string[] = Array.isArray(result.failed) ? result.failed.map((item: { error?: string }) => item.error || 'Delete failed') : [];
  const remaining = Array.isArray(result.remainingSessionIds)
    ? (result.remainingSessionIds as string[]).filter(sessionId => !keepSessionIds.includes(sessionId)) : null;
  return {
    groupDeleted: failures.length === 0 && (remaining === null || remaining.length === 0),
    deletedSessionIds: Array.isArray(result.deletedSessionIds) ? result.deletedSessionIds as string[] : undefined,
    failures,
  };
}

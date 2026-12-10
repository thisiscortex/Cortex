import type { Project, ProjectSession } from '@/lib/types';
import type { EngineKind } from '@/lib/engines/types';
import { projectSlugForCwd } from '@/lib/project-label';

export interface SidebarFolder { id: string; cwd: string; label: string; nativeSlug?: string }
/**
 * `folderLabel`/`folderCwd` remember a native target, whose project vanishes with its last own session.
 * `sourceRetired` marks a row that outlived its deleted folder, whose empty native header must stay hidden.
 */
export interface SidebarPlacement { slug: string; sessionId: string; folderId: string; folderLabel?: string; folderCwd?: string; sourceRetired?: true }
/** A project the user removed from the sidebar without touching provider data; it returns once a newer session appears. */
export interface SidebarHiddenProject { slug: string; seenMtime: number }
export interface SidebarFolderState { folders: SidebarFolder[]; placements: SidebarPlacement[]; hiddenProjects?: SidebarHiddenProject[] }
export interface SidebarFolderStore { version: 1; providers: Partial<Record<EngineKind, SidebarFolderState>> }
export type GroupedSession = ProjectSession & { originSlug?: string };
export type SidebarProject = Project & { sidebarFolder?: SidebarFolder; sidebarGrouped?: boolean };
export const EMPTY_FOLDER_STATE: SidebarFolderState = { folders: [], placements: [] };
export const SESSION_DRAG_TYPE = 'application/x-cortex-sidebar-session';
export const PROJECT_PIN_DRAG_TYPE = 'application/x-cortex-sidebar-project-pin';
const providers: readonly EngineKind[] = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'];
const validString = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value);

export function parseSidebarFolderStore(raw: string | null): SidebarFolderStore {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed.version !== 1) throw new Error('Unknown schema');
    const result: SidebarFolderStore = { version: 1, providers: {} };
    for (const provider of providers) {
      const state = parsed.providers?.[provider];
      if (!state) continue;
      result.providers[provider] = {
        folders: (Array.isArray(state.folders) ? state.folders : []).filter((item: SidebarFolder) => item && validString(item.id) && item.id.startsWith('sidebar-folder:') && validString(item.cwd) && validString(item.label) && (item.nativeSlug === undefined || validString(item.nativeSlug))).slice(0, 500),
        placements: (Array.isArray(state.placements) ? state.placements : []).filter((item: SidebarPlacement) => item && validString(item.slug) && validString(item.sessionId) && validString(item.folderId) && (item.sourceRetired === undefined || item.sourceRetired === true) && (item.folderLabel === undefined || validString(item.folderLabel)) && (item.folderCwd === undefined || validString(item.folderCwd))).slice(0, 50_000),
        ...(Array.isArray(state.hiddenProjects) ? { hiddenProjects: state.hiddenProjects.filter((item: SidebarHiddenProject) => item && validString(item.slug) && Number.isFinite(item.seenMtime)).slice(0, 5_000) } : {}),
      };
    }
    return result;
  } catch { return { version: 1, providers: {} }; }
}

export function sessionProjectSlug(project: Project, sessionOrId: string | ProjectSession): string {
  return ((typeof sessionOrId === 'string' ? project.sessions.find(session => session.sessionId === sessionOrId) : sessionOrId) as GroupedSession | undefined)?.originSlug || project.slug;
}

/** A display projection: every session keeps its original provider slug. */
export function groupSidebarProjects(projects: Project[], state: SidebarFolderState): SidebarProject[] {
  if (!state.folders.length && !state.placements.length && !state.hiddenProjects?.length) return projects;
  const groups = new Map<string, SidebarProject>();
  for (const folder of state.folders) groups.set(folder.id, { slug: folder.id, label: folder.label, derivedLabel: folder.cwd, sessions: [], sidebarFolder: folder, sidebarGrouped: true });
  for (const project of projects) groups.set(project.slug, { ...project, sessions: [] });
  // A folder owns its directory's native project, recorded or not: until first-send
  // adoption records `nativeSlug`, a pending row already lives in that project. The
  // folder header then owns all of its rows, so one directory shows once.
  const nativeOwner = new Map<string, string>();
  for (const folder of state.folders) {
    const slug = folder.nativeSlug ?? projectSlugForCwd(folder.cwd);
    if (!nativeOwner.has(slug)) nativeOwner.set(slug, folder.id);
  }
  const placements = new Map(state.placements.map(item => [`${item.slug}\0${item.sessionId}`, item.folderId]));
  // A remembered native target outlives its project while moved rows still live there.
  const remembered = new Map(state.placements.flatMap(item => item.folderLabel && item.folderCwd ? [[item.folderId, { id: item.folderId, cwd: item.folderCwd, label: item.folderLabel }] as const] : []));
  const placementTarget = (folderId: string): SidebarProject | undefined => {
    const owned = groups.get(nativeOwner.get(folderId) ?? folderId);
    const folder = remembered.get(folderId);
    if (owned || !folder) return owned;
    const sameDirectory = state.folders.find(candidate => candidate.cwd === folder.cwd);
    if (sameDirectory) return groups.get(sameDirectory.id);
    const group: SidebarProject = { slug: folder.id, label: folder.label, derivedLabel: folder.cwd, sessions: [], sidebarFolder: folder, sidebarGrouped: true };
    groups.set(folder.id, group);
    return group;
  };
  const ids = new Set<string>(), duplicates = new Set<string>();
  for (const project of projects) for (const session of project.sessions) {
    if (ids.has(session.sessionId)) duplicates.add(session.sessionId);
    ids.add(session.sessionId);
  }
  for (const project of projects) for (const session of project.sessions) {
    const target = placementTarget(duplicates.has(session.sessionId) ? '' : placements.get(`${project.slug}\0${session.sessionId}`) || '')
      || groups.get(nativeOwner.get(project.slug) || '') || groups.get(project.slug)!;
    if (target.slug !== project.slug) {
      target.sidebarGrouped = true;
      groups.get(project.slug)!.sidebarGrouped = true;
      target.sessions.push({ ...session, originSlug: project.slug } as GroupedSession);
    } else target.sessions.push(session);
  }
  for (const group of groups.values()) if (group.sidebarGrouped) group.sessions.sort((a, b) => b.mtime - a.mtime);
  // A newly created folder already represents its native project; keep one header
  // when all of that project's rows are in the custom folder. Other empty sources
  // stay visible so sessions can be dragged home.
  const aliases = new Set(state.folders.flatMap(folder => folder.nativeSlug ? [folder.nativeSlug] : []));
  for (const item of state.placements) if (item.sourceRetired) aliases.add(item.slug);
  const hidden = new Map((state.hiddenProjects ?? []).map(item => [item.slug, item.seenMtime]));
  const isHidden = (group: SidebarProject) => !group.sidebarFolder && hidden.has(group.slug)
    && group.sessions.every(session => session.mtime <= hidden.get(group.slug)!);
  return [...groups.values()].filter(group => !nativeOwner.has(group.slug) && !isHidden(group) && (group.sidebarFolder || group.sessions.length > 0 || !aliases.has(group.slug)));
}

/** The catalog project a row's pin belongs to; a folder shares its directory's project, which it replaces in the list. */
export function projectPinSlug(project: SidebarProject): string {
  const folder = project.sidebarFolder;
  return folder ? folder.nativeSlug ?? projectSlugForCwd(folder.cwd) : project.slug;
}

export function readProjectPinDrag(raw: string): { provider: EngineKind; slug: string } | null {
  try {
    const value = JSON.parse(raw);
    return providers.includes(value.provider) && validString(value.slug) ? { provider: value.provider, slug: value.slug } : null;
  } catch { return null; }
}

export function readSessionDrag(raw: string): { provider: EngineKind; slug: string; sessionId: string } | null {
  try {
    const value = JSON.parse(raw);
    return providers.includes(value.provider) && validString(value.slug) && validString(value.sessionId)
      ? { provider: value.provider, slug: value.slug, sessionId: value.sessionId } : null;
  } catch { return null; }
}

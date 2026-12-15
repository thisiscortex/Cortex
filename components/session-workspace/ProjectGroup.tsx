'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { GitFork, Pin } from 'lucide-react';
import { deleteSidebarProject } from './deleteGroupedSessions';
import { SESSION_DRAG_TYPE, projectPinSlug, readSessionDrag, sessionProjectSlug, type SidebarProject } from './sidebarFolders';
import { renameSidebarFolder, removeDeletedSidebarFolder, removeSidebarFolder, sidebarSessionsMovedOut, sidebarSessionsMovedOutOfProject, hideSidebarProject } from './hooks/useSidebarFolders';
import type { Project } from '@/lib/types';
import type { Source } from '../ChatView';
import { copyTextToClipboard } from '@/lib/browser-actions';
import { timeAgo } from '../format';
import { SessionContextMenu } from './SessionContextMenu';
import { ProjectContextMenu } from './ProjectContextMenu';
import { downloadSessionTranscript } from './downloadSessionTranscript';
import { revealSessionFile } from './sessionRowActions';
import { HoverScrollTitle } from './HoverScrollTitle';
import { SessionTitleSkeleton } from './SessionTitleSkeleton';
import { providerLabel } from './providerInfo';
import { sessionActivityKey } from '@/lib/session-activity';
import { SessionActivityIndicator } from './SessionActivityIndicator';
import { SessionFinishedIndicator } from './SessionFinishedIndicator';
import type { OpenChat, ProjectMenuState, Provider, SessionMenuState } from './types';
import { useProjectSessionWindow } from './hooks/useProjectSessionWindow';
import { isUnidentifiedPendingSession, type SidebarSession } from './pendingSessionRows';
import { InlineRename } from './InlineRename';
import { requestSessionRename } from './sessionRename';
import { SESSION_RENAME_CAN_RESET } from '@/lib/session-rename-capabilities';
import { ChatLockDialog } from '@/components/chat-lock/ChatLockDialog';
import type { ChatLockTarget } from '@/components/chat-lock/types';
import { ProjectSessionPager } from './ProjectSessionPager';
import type { ProjectPagingState } from './hooks/useSessionCatalog';
import {
  type TaskNotificationSidebarRevealRequest,
  useRequestedSessionReveal,
} from './hooks/useRequestedSessionReveal';
import { ProjectHeader } from './ProjectHeader';
import { projectSlugForCwd } from '@/lib/project-label';
import { useSidebarProjectCollapsed } from './hooks/useSidebarCollapsedProjects';
import { SessionAttentionIndicator } from './SessionAttentionIndicator';
import { ReflexRoleIcon } from '../reflex-workspace/ReflexRoleIcon';
import { reflexRoleKey, useReflexRoles } from '../reflex-workspace/useReflexRoles';
import type { SessionAttention } from './hooks/useSessionAttention';
import { ForkRowToggle } from '../session-fork/ForkRowToggle';
import { arrangeForkRows, EMPTY_FORK_INFO, forkAncestorIds, type ForkInfoMap } from '../session-fork/forkTree';
import forkStyles from '../session-fork/session-fork.module.css';
import { useIsMiniAppProject } from '../cortex-builder/mini-app/miniAppProjects';
import type { FolderAppearanceTarget } from '../project-tags/ProjectAppearancePopover';
// A messenger's run directory, one contact's folder inside it
// (`<run dir>/contacts/ar_<platform>_<name>_<phone or id>`, bot/shared/contact-space.js),
// or an Accountant company workspace (`<run dir>/companies/<slug>`).
const messengerSlug = (slug: string, dir: string) => slug.endsWith(dir)
  || slug.includes(`${dir}-contacts-`) || slug.includes(`${dir}-companies-`);
export const isWhatsAppProject = (p: Project) => messengerSlug(p.slug, 'whatsapp-autoreply');
export const isTelegramProject = (p: Project) => messengerSlug(p.slug, 'telegram-autoreply');
const EMPTY_WORKING_SESSION_KEYS: ReadonlySet<string> = new Set();
const FORK_INDENT_PX = 14;
const MAX_FORK_INDENT_DEPTH = 2;

/** Either messenger sidecar's dedicated run directory. Used to keep both out of
 *  the ordinary Local CLI list, which would otherwise show every bot turn. */
export const isMessengerProject = (p: Project) => isWhatsAppProject(p) || isTelegramProject(p);
export function isCortexBuilderWorkspacePath(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  return normalized.endsWith('cortexdev/cortex-ai')
    || normalized.endsWith('cortexdev/w3i')
    || normalized.endsWith('cortexdev/callbot');
}

// Names are display text, so identity comes from the slug. A custom folder's
// slug is random; its derivedLabel holds the folder's path instead.
export function isCortexBuilderWorkspaceProject(project: Project): boolean {
  const slug = project.slug.toLowerCase();
  return slug.endsWith('-cortexdev-cortex-ai') || slug.endsWith('-cortexdev-w3i') || slug.endsWith('-cortexdev-callbot')
    || isCortexBuilderWorkspacePath(project.derivedLabel ?? project.label);
}

/** A mini app project Cortex Builder generated (~/Documents/Cortex Mini Apps/<id>). */
export function isCortexMiniAppProject(project: Project): boolean {
  return project.slug.toLowerCase().includes('-documents-cortex-mini-apps-');
}

/** What the sidebar's Cortex Builder badge asks Builder to open. */
export interface BuilderOpenRequest {
  /** Builder's Target: Cortex for a Builder workspace, or this mini app project (by its slug). */
  target: { kind: 'cortex' } | { kind: 'miniapp'; slug: string; path?: string };
}

export function isOpenbotWorkspacePath(value: string | undefined): boolean {
  if (!value) return false;
  return value.toLowerCase().includes('openbot-session');
}

export function isOpenbotWorkspaceProject(project: Project): boolean {
  return isOpenbotWorkspacePath(project.derivedLabel ?? project.label) || isOpenbotWorkspacePath(project.slug);
}

export function projectMatchesCwd(project: Project, cwd: string | undefined): boolean {
  if (!cwd) return false;
  const normalizedCwd = cwd.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  if (projectSlugForCwd(normalizedCwd) === project.slug.toLowerCase()) return true;
  return normalizedCwd === (project.derivedLabel ?? project.label).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
}

export function canRenameProjectSession(
  session: Project['sessions'][number],
  readOnly: boolean | ((session: Project['sessions'][number]) => boolean),
  hasRenameHandler: boolean,
): boolean {
  return hasRenameHandler && !(typeof readOnly === 'function' ? readOnly(session) : readOnly);
}

export function ProjectGroup({
  project,
  dragEnabled = false,
  activeKey,
  openChat,
  provider,
  onNewSession,
  onSessionDeleted,
  onForkSession,
  forkInfo = EMPTY_FORK_INFO,
  onContinueSession,
  source = 'local',
  readOnly = false,
  showBuilderWorkspace = false,
  onOpenBuilder,
  showOpenbotWorkspace = false,
  onOpenOpenbot,
  activeCwd,
  workingSessionKeys = EMPTY_WORKING_SESSION_KEYS,
  unseenFinishedSessionKeys = EMPTY_WORKING_SESSION_KEYS,
  sessionAttention,
  onOpenPopup,
  onProjectRemoved,
  onProjectNameChanged,
  onSessionNameChanged,
  onCatalogRefreshNeeded,
  isSessionPinned,
  onToggleSessionPin,
  pageState,
  projectPin,
  pinReorderEnabled = false,
  onToggleProjectPin,
  folderColor,
  folderTagName,
  folderTagColor,
  onEditFolderAppearance,
  onLoadMoreSessions,
  onRetryLoadMoreSessions,
  notificationRevealRequest,
  onNotificationRevealHandled,
}: {
  project: SidebarProject;
  dragEnabled?: boolean;
  activeKey: string | null;
  openChat: OpenChat;
  provider: Provider;
  onNewSession: (project: Project) => Promise<void>;
  onSessionDeleted: (key: string, slug: string, sessionId: string) => void;
  onForkSession?: (source: { provider: Provider; slug: string; sessionId: string; title: string }) => void;
  forkInfo?: ForkInfoMap;
  onContinueSession?: (source: { provider: Provider; slug: string; sessionId: string; title: string }) => void;
  source?: Source;
  readOnly?: boolean | ((session: Project['sessions'][number]) => boolean);
  showBuilderWorkspace?: boolean;
  onOpenBuilder?: (request?: BuilderOpenRequest) => void;
  showOpenbotWorkspace?: boolean;
  onOpenOpenbot?: () => void;
  activeCwd?: string;
  workingSessionKeys?: ReadonlySet<string>;
  unseenFinishedSessionKeys?: ReadonlySet<string>;
  sessionAttention?: ReadonlyMap<string, SessionAttention>;
  onOpenPopup?: (target: { provider: Provider; slug: string; sessionId: string }) => void;
  onProjectRemoved: (deletedSessionIds?: readonly string[], projectRemoved?: boolean) => void;
  onProjectNameChanged?: (label: string, derivedLabel: string) => void;
  /** `saved` marks the call made once the server stored the name (not the optimistic or reverted one). */
  onSessionNameChanged?: (key: string, slug: string, sessionId: string, title: string, derivedTitle: string, saved?: boolean) => void;
  onCatalogRefreshNeeded?: () => void;
  isSessionPinned?: (slug: string, sessionId: string) => boolean;
  onToggleSessionPin?: (slug: string, sessionId: string, pinned: boolean) => void;
  pageState?: ProjectPagingState;
  /** The pin state of the project behind this row; a sidebar folder has no page of its own. */
  projectPin?: ProjectPagingState;
  /** Pinned projects reorder by dragging their header; other folders stay in activity order. */
  pinReorderEnabled?: boolean;
  onToggleProjectPin?: (slug: string, pinned: boolean) => void;
  folderColor?: string;
  folderTagName?: string;
  folderTagColor?: string;
  onEditFolderAppearance?: (target: FolderAppearanceTarget) => void;
  onLoadMoreSessions?: (slug: string) => void;
  onRetryLoadMoreSessions?: (slug: string) => void;
  notificationRevealRequest?: TaskNotificationSidebarRevealRequest | null;
  onNotificationRevealHandled?: (requestId: number) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const reflexRoles = useReflexRoles();
  const sessionSlugs = useMemo(() => new Map(project.sessions.map(session => [session.sessionId, sessionProjectSlug(project, session)])), [project]);
  const sessionSlug = useCallback((id: string) => sessionSlugs.get(id) || project.slug, [sessionSlugs, project.slug]);
  const [collapsed, setCollapsed] = useSidebarProjectCollapsed(provider, project.slug);
  const [sessionMenu, setSessionMenu] = useState<SessionMenuState | null>(null);
  const [projectMenu, setProjectMenu] = useState<ProjectMenuState | null>(null);
  const [editingProjectName, setEditingProjectName] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [lockTarget, setLockTarget] = useState<ChatLockTarget | null>(null);
  const [collapsedForkParents, setCollapsedForkParents] = useState<ReadonlySet<string>>(new Set());
  const derivedLabel = project.derivedLabel ?? project.label;
  const displayLabel = project.messengerAccountLabel && isWhatsAppProject(project)
    ? `${project.messengerAccountLabel} · ${project.label}`
    : project.label;
  const live = isWhatsAppProject(project);
  const isBuilderWorkspace = showBuilderWorkspace && isCortexBuilderWorkspaceProject(project);
  // Mini apps Builder generated, plus any folder where a chat wrote one.
  const knownMiniAppFolder = useIsMiniAppProject(showBuilderWorkspace && !isBuilderWorkspace, project.slug, (project as { sidebarFolder?: unknown }).sidebarFolder ? derivedLabel : undefined);
  const isMiniAppProject = showBuilderWorkspace && !isBuilderWorkspace && (isCortexMiniAppProject(project) || knownMiniAppFolder);
  const isOpenbotWorkspace = showOpenbotWorkspace && isOpenbotWorkspaceProject(project);
  const openbotBotId = isOpenbotWorkspace ? derivedLabel.split('/').pop() : null;
  // A draft whose first turn is still running owns its pending row until the
  // view adopts the durable session key.
  const isActiveSession = (session: SidebarSession) => (
    activeKey === `${provider}:${source}:${sessionSlug(session.sessionId)}:${session.sessionId}`
    || (!!session.pendingDraftKey && activeKey === session.pendingDraftKey)
  );
  const containsActiveSession = !project.sidebarGrouped && activeKey?.startsWith(`${provider}:${source}:${project.slug}:`) === true
    || project.sessions.some(isActiveSession);
  const isOpenProject = containsActiveSession || ((!project.sidebarGrouped || project.sidebarFolder?.cwd === activeCwd) && projectMatchesCwd(project, activeCwd));
  const qs = `?provider=${provider}`;
  const activeSessionId = project.sessions.find(isActiveSession)?.sessionId;
  const hasWorkingSession = project.sessions.some((session) => (
    isUnidentifiedPendingSession(session) || workingSessionKeys.has(sessionActivityKey(provider, session.sessionId))
  ));
  // Rows sit in tree order; every window and reveal index below refers to it.
  const forkRows = useMemo(
    () => arrangeForkRows<SidebarSession>(project.sessions, forkInfo, collapsedForkParents),
    [collapsedForkParents, forkInfo, project.sessions],
  );
  const activeForkAncestors = useMemo(
    () => new Set(activeSessionId ? forkAncestorIds(activeSessionId, forkInfo) : []),
    [activeSessionId, forkInfo],
  );
  // Reveal a fork once when it opens, so collapsing its parent afterwards sticks.
  const revealedForkRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!activeSessionId || !forkInfo.has(activeSessionId)) {
      revealedForkRef.current = undefined;
      return;
    }
    if (revealedForkRef.current === activeSessionId) return;
    revealedForkRef.current = activeSessionId;
    const ancestors = forkAncestorIds(activeSessionId, forkInfo);
    setCollapsedForkParents((current) => {
      if (!ancestors.some((id) => current.has(id))) return current;
      const next = new Set(current);
      ancestors.forEach((id) => next.delete(id));
      return next;
    });
  }, [activeSessionId, forkInfo]);
  const toggleForks = useCallback((sessionId: string) => {
    setCollapsedForkParents((current) => {
      const next = new Set(current);
      if (!next.delete(sessionId)) next.add(sessionId);
      return next;
    });
  }, []);
  const displayTitle = (session: SidebarSession) => session.contactName || forkInfo.get(session.sessionId)?.title || session.title;
  const activeSessionIndex = forkRows.findIndex((row) => isActiveSession(row.session));
  const notificationRevealSessionIndex = notificationRevealRequest
    && notificationRevealRequest.key === activeKey
    && notificationRevealRequest.provider === provider
    && notificationRevealRequest.source === source
    ? forkRows.findIndex(({ session }) => (
      session.sessionId === notificationRevealRequest.sessionId
      && sessionSlug(session.sessionId) === notificationRevealRequest.slug
    ))
    : -1;
  const menuSessionIndex = sessionMenu
    ? forkRows.findIndex(({ session }) => session.sessionId === sessionMenu.sessionId)
    : -1;
  const editingSessionIndex = editingSessionId
    ? forkRows.findIndex(({ session }) => session.sessionId === editingSessionId)
    : -1;
  const sessionWindow = useProjectSessionWindow({
    count: forkRows.length,
    collapsed,
    pinnedIndexes: [activeSessionIndex, menuSessionIndex, editingSessionIndex],
  });
  const notificationRevealRowRef = useRequestedSessionReveal({
    requestId: notificationRevealSessionIndex >= 0 ? notificationRevealRequest?.id ?? null : null,
    sessionIndex: notificationRevealSessionIndex,
    collapsed,
    setCollapsed,
    onHandled: onNotificationRevealHandled,
  });
  const catalogBackedProject = !!pageState;
  const projectWritable = pageState?.projectWritable === true;
  const projectLockAllowed = !project.sidebarGrouped && catalogBackedProject && projectWritable;
  // A project not yet in the catalog (a draft's pending row) has nothing on disk to delete. A project with
  // real rows exists even while its page state is missing (catalog loading, stale or timed out).
  const hasDurableRows = project.sessions.some(session => !(session as SidebarSession).pendingDraftKey && !isUnidentifiedPendingSession(session));
  const projectDeleteAllowed = !project.sidebarGrouped && provider !== 'antigravity'
    && (pageState ? pageState.projectWritable : hasDurableRows);

  const closeMenus = useCallback(() => {
    setSessionMenu(null);
    setProjectMenu(null);
  }, []);

  const openProjectMenu = useCallback((x: number, y: number) => {
    setSessionMenu(null);
    setProjectMenu({ x, y });
  }, []);

  const canDeleteSession = useCallback((session: Project['sessions'][number]) => (
    provider !== 'antigravity'
    && !(typeof readOnly === 'function' ? readOnly(session) : readOnly)
  ), [provider, readOnly]);

  // A regular project whose rows were dragged elsewhere has no rows left to prove it deletable, yet it must stay deletable.
  const projectDeleteMenuAllowed = !project.sidebarGrouped ? projectDeleteAllowed
    : project.sidebarFolder ? project.sessions.length > 0 && project.sessions.every(canDeleteSession)
    : provider !== 'antigravity' && project.sessions.every(canDeleteSession);

  // Antigravity data cannot be deleted, so its projects can only leave the sidebar.
  const projectHideAllowed = !project.sidebarFolder && provider === 'antigravity' && hasDurableRows;

  const revealSession = useCallback(async (sessionId: string) => {
    closeMenus();
    await revealSessionFile(provider, sessionSlug(sessionId), sessionId);
  }, [closeMenus, sessionSlug, provider]);

  const exportSession = useCallback((sessionId: string) => {
    closeMenus();
    void downloadSessionTranscript({
      slug: sessionSlug(sessionId),
      sessionId,
      provider,
    }).catch((error) => window.alert(error instanceof Error ? error.message : ui('couldNotExportTheTranscript')));
  }, [ui, closeMenus, sessionSlug, provider]);

  const deleteSession = useCallback(async (sessionId: string, key: string) => {
    closeMenus();
    if (!window.confirm(ui('deleteThisSessionThisCannotBeUndone'))) return;
    try {
      const res = await fetch(`/api/session/${encodeURIComponent(sessionSlug(sessionId))}/${encodeURIComponent(sessionId)}${qs}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      onSessionDeleted(key, sessionSlug(sessionId), sessionId);
    } catch (e: any) {
      window.alert(e?.message || ui('couldNotDeleteSession'));
    }
  }, [ui, closeMenus, onSessionDeleted, sessionSlug, qs]);

  const createProjectSession = useCallback(() => {
    closeMenus();
    void onNewSession(project);
  }, [closeMenus, onNewSession, project]);

  const renameProject = useCallback(async (name: string) => {
    setEditingProjectName(false);
    const optimistic = name || derivedLabel;
    if (name && optimistic === displayLabel) return;
    if (project.sidebarFolder) {
      try { renameSidebarFolder(provider, project.sidebarFolder.id, name); }
      catch (error) { window.alert(error instanceof Error ? error.message : ui('couldNotRenameTheFolder')); }
      return;
    }
    onProjectNameChanged?.(optimistic, derivedLabel);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/name`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, name }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not rename the folder.');
      onProjectNameChanged?.(body.label || optimistic, body.derivedLabel || derivedLabel);
      if (body.refreshed === false) onCatalogRefreshNeeded?.();
    } catch (error) {
      onProjectNameChanged?.(displayLabel, derivedLabel);
      window.alert(error instanceof Error ? error.message : ui('couldNotRenameTheFolder'));
    }
  }, [ui, derivedLabel, displayLabel, onCatalogRefreshNeeded, onProjectNameChanged, project.slug, project.sidebarFolder, provider]);

  const renameSession = useCallback(async (session: Project['sessions'][number], name: string) => {
    setEditingSessionId(null);
    if (!name && !SESSION_RENAME_CAN_RESET[provider]) return;
    if (!onSessionNameChanged) return;
    await requestSessionRename({
      provider,
      key: `${provider}:${source}:${sessionSlug(session.sessionId)}:${session.sessionId}`,
      slug: sessionSlug(session.sessionId),
      sessionId: session.sessionId,
      previousTitle: session.title,
      derivedTitle: session.derivedTitle ?? session.title,
      name,
      onNameChanged: onSessionNameChanged,
      onCatalogRefreshNeeded,
    });
  }, [onCatalogRefreshNeeded, onSessionNameChanged, sessionSlug, provider, source]);

  const removeProject = useCallback(() => {
    const deleteConversations = async () => {
      closeMenus();
      const confirmed = window.confirm(
        t('deleteAllConversationsConfirm', { project: displayLabel }),
      );
      if (!confirmed) return;
      try {
        const folder = project.sidebarFolder;
        const nativeSlug = projectPinSlug(project);
        const result = await deleteSidebarProject(project, provider, (slug, sessionId) =>
          onSessionDeleted(`${provider}:${source}:${slug}:${sessionId}`, slug, sessionId),
        projectPin && folder ? { slug: nativeSlug, keepSessionIds: sidebarSessionsMovedOut(provider, folder.id, nativeSlug) }
          : projectPin && project.sidebarGrouped ? { slug: nativeSlug, keepSessionIds: sidebarSessionsMovedOutOfProject(provider, nativeSlug) } : undefined);
        if (result.failures.length) window.alert(`${result.failures.length}: ${result.failures[0]}`);
        if (result.groupDeleted && (folder || (projectPin && project.sidebarGrouped))) removeDeletedSidebarFolder(provider, folder?.id ?? nativeSlug, nativeSlug);
        if (!project.sidebarGrouped) onProjectRemoved(result.deletedSessionIds, result.groupDeleted); else onCatalogRefreshNeeded?.();
      } catch (error) {
        window.alert(error instanceof Error ? error.message : ui('couldNotDeleteTheFolder'));
      }
    };
    void deleteConversations();
  }, [ui, closeMenus, displayLabel, onProjectRemoved, project, projectPin, provider, t, onSessionDeleted, source, onCatalogRefreshNeeded]);

  return (
    <div className="project-group" onDrop={event => { if (dragEnabled && readSessionDrag(event.dataTransfer.getData(SESSION_DRAG_TYPE))?.provider === provider) setCollapsed(false); }}>
      <ProjectHeader
        collapsed={collapsed}
        isOpenProject={isOpenProject}
        derivedLabel={derivedLabel}
        displayLabel={displayLabel}
        editing={editingProjectName}
        pinned={projectPin?.pinned === true}
        hiddenWorking={collapsed && hasWorkingSession}
        folderColor={folderColor}
        folderTagName={folderTagName}
        folderTagColor={folderTagColor}
        pinDragPayload={pinReorderEnabled ? JSON.stringify({ provider, slug: projectPinSlug(project) }) : undefined}
        builderWorkspace={isBuilderWorkspace || isMiniAppProject}
        openbotWorkspace={isOpenbotWorkspace}
        onToggle={() => setCollapsed((value) => !value)}
        onOpenContextMenu={openProjectMenu}
        onNewSession={createProjectSession}
        onRename={renameProject}
        onCancelRename={() => setEditingProjectName(false)}
        onOpenBuilder={() => onOpenBuilder?.({ target: isMiniAppProject ? { kind: 'miniapp', slug: project.slug, path: derivedLabel } : { kind: 'cortex' } })}
        onOpenOpenbot={onOpenOpenbot}
      />
      <div
        ref={sessionWindow.listRef}
        style={{
          display: collapsed ? 'none' : 'block',
          height: sessionWindow.totalHeight,
          position: 'relative',
        }}
      >
        {sessionWindow.indexes.map((sessionIndex) => {
          const row = forkRows[sessionIndex];
          const s: SidebarSession = row.session;
          const forkDepth = Math.min(row.depth, MAX_FORK_INDENT_DEPTH);
          const key = `${provider}:${source}:${sessionSlug(s.sessionId)}:${s.sessionId}`;
          const url = `/api/session/${encodeURIComponent(sessionSlug(s.sessionId))}/${encodeURIComponent(s.sessionId)}${qs}`;
          const sessionReadOnly = typeof readOnly === 'function' ? readOnly(s) : readOnly;
          const sessionTitle = displayTitle(s);
          const unidentified = isUnidentifiedPendingSession(s);
          // A pending row has no provider session id yet, so there is nothing to rename.
          const sessionRenameAllowed = !unidentified && canRenameProjectSession(s, readOnly, !!onSessionNameChanged);
          const active = isActiveSession(s);
          const holdsActiveFork = row.forksCollapsed && activeForkAncestors.has(s.sessionId);
          // Re-opening a draft from its own row would discard the running draft view.
          const draftOpen = !!s.pendingDraftKey && activeKey === s.pendingDraftKey;
          const working = unidentified || workingSessionKeys.has(sessionActivityKey(provider, s.sessionId));
          const attention = sessionAttention?.get(key);
          return (
            <div
              key={s.pendingDraftKey ?? `${sessionSlug(s.sessionId)}:${s.sessionId}`}
              ref={sessionIndex === notificationRevealSessionIndex ? notificationRevealRowRef : undefined}
              className={`session-item${active ? ' active' : ''}${holdsActiveFork ? ` ${forkStyles.forkHoldsActive}` : ''}`}
              data-session-index={sessionIndex}
              draggable={dragEnabled && !unidentified && !editingSessionId}
              onDragStart={event => {
                if (!dragEnabled || unidentified || editingSessionId) { event.preventDefault(); return; }
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData(SESSION_DRAG_TYPE, JSON.stringify({ provider, slug: sessionSlug(s.sessionId), sessionId: s.sessionId }));
              }}
              style={{
                boxSizing: 'border-box',
                height: sessionWindow.rowHeight - 2,
                left: 0,
                marginBottom: 2,
                ...(forkDepth ? { paddingLeft: 18 + forkDepth * FORK_INDENT_PX } : {}),
                ...(reflexRoles.has(reflexRoleKey(provider, s.sessionId)) ? { paddingRight: 34 } : {}),
                position: 'absolute',
                right: 0,
                top: sessionIndex * sessionWindow.rowHeight,
              }}
              onClick={() => draftOpen || unidentified ? undefined :
                openChat(key, {
                  title: sessionTitle,
                  meta: provider === 'claude' ? s.sessionId : `${providerLabel(provider)} · ${s.sessionId}`,
                  source,
                  url,
                  reload: live,
                  sendUrl: sessionReadOnly ? undefined : url,
                })
              }
              onContextMenu={(e) => {
                e.preventDefault();
                if (unidentified) return;
                setProjectMenu(null);
                setSessionMenu({ x: e.clientX, y: e.clientY, sessionId: s.sessionId, key });
              }}
              onDoubleClick={(event) => {
                if (!sessionRenameAllowed) return;
                event.stopPropagation();
                setEditingSessionId(s.sessionId);
              }}
            >
              {forkDepth ? (
                <span
                  aria-hidden
                  className={`${forkStyles.forkBranch}${row.branchContinues ? ` ${forkStyles.forkBranchContinues}` : ''}`}
                  style={{ left: 8 + (forkDepth - 1) * FORK_INDENT_PX }}
                />
              ) : null}
              {editingSessionId === s.sessionId ? (
                <InlineRename
                  value={sessionTitle}
                  label={t('renameSession')}
                  onSave={async (name) => { if (name === sessionTitle) setEditingSessionId(null); else await renameSession(s, name); }}
                  onCancel={() => setEditingSessionId(null)}
                />
              ) : row.hasForks ? (
                <div className={forkStyles.forkTitleRow}>
                  <HoverScrollTitle className="session-title" text={sessionTitle} />
                  <ForkRowToggle collapsed={row.forksCollapsed} holdsActive={holdsActiveFork} onToggle={() => toggleForks(s.sessionId)} />
                </div>
              ) : s.titlePending ? <SessionTitleSkeleton label={t('generatingSessionTitle')} />
                : <HoverScrollTitle className="session-title" text={sessionTitle} />}
              {(() => {
                const reflexRole = reflexRoles.get(reflexRoleKey(provider, s.sessionId));
                return reflexRole ? <ReflexRoleIcon role={reflexRole.role} workspaceName={reflexRole.workspaceName} /> : null;
              })()}
              <div className="session-meta">
                {attention ? <SessionAttentionIndicator attention={attention} /> : <>
                  {working ? <SessionActivityIndicator /> : unseenFinishedSessionKeys.has(sessionActivityKey(provider, s.sessionId)) ? <SessionFinishedIndicator /> : null}
                  {isSessionPinned?.(sessionSlug(s.sessionId), s.sessionId) ? <Pin size={10} strokeWidth={2.4} aria-label={t('pinnedSessions')} style={{ marginRight: 4, verticalAlign: -1 }} /> : null}
                  {!row.depth && forkInfo.has(s.sessionId) ? <GitFork size={10} strokeWidth={2.4} aria-label={t('forkedSession')} style={{ marginRight: 4, verticalAlign: -1 }} /> : null}
                  {openbotBotId ? <span className="session-openbot-tag">{openbotBotId}</span> : null}
                  {timeAgo(s.mtime)}
                </>}
              </div>
            </div>
          );
        })}
      </div>
      <ProjectSessionPager
        collapsed={collapsed}
        page={pageState}
        onLoadMore={onLoadMoreSessions ? () => onLoadMoreSessions(project.slug) : undefined}
        onRetry={onRetryLoadMoreSessions ? () => onRetryLoadMoreSessions(project.slug) : undefined}
      />
      {sessionMenu && (
        <SessionContextMenu
          x={sessionMenu.x}
          y={sessionMenu.y}
          onClose={closeMenus}
          onCopyId={() => { copyTextToClipboard(sessionMenu.sessionId); closeMenus(); }}
          pinned={isSessionPinned?.(sessionSlug(sessionMenu.sessionId), sessionMenu.sessionId) === true}
          onTogglePin={onToggleSessionPin ? () => {
            onToggleSessionPin(sessionSlug(sessionMenu.sessionId), sessionMenu.sessionId, !isSessionPinned?.(sessionSlug(sessionMenu.sessionId), sessionMenu.sessionId));
            closeMenus();
          } : undefined}
          onRename={project.sessions.some((session) => (
            session.sessionId === sessionMenu.sessionId
            && canRenameProjectSession(session, readOnly, !!onSessionNameChanged)
          )) ? () => {
            setEditingSessionId(sessionMenu.sessionId);
            closeMenus();
          } : undefined}
          onReveal={() => revealSession(sessionMenu.sessionId)}
          onExport={() => exportSession(sessionMenu.sessionId)}
          onOpenPopup={onOpenPopup ? () => {
            onOpenPopup({ provider, slug: sessionSlug(sessionMenu.sessionId), sessionId: sessionMenu.sessionId });
            closeMenus();
          } : undefined}
          onFork={onForkSession ? () => {
            const session = project.sessions.find((candidate) => candidate.sessionId === sessionMenu.sessionId);
            if (session) onForkSession({ provider, slug: sessionSlug(session.sessionId), sessionId: session.sessionId, title: displayTitle(session) });
            closeMenus();
          } : undefined}
          onContinue={onContinueSession ? () => {
            const session = project.sessions.find((candidate) => candidate.sessionId === sessionMenu.sessionId);
            if (session) onContinueSession({ provider, slug: sessionSlug(session.sessionId), sessionId: session.sessionId, title: session.contactName || session.title });
            closeMenus();
          } : undefined}
          onLock={typeof window !== 'undefined' && window.claudeSessions?.chatLock
            && project.sessions.some((session) => session.sessionId === sessionMenu.sessionId
              && !(typeof readOnly === 'function' ? readOnly(session) : readOnly)
              && !workingSessionKeys.has(sessionActivityKey(provider, session.sessionId))) ? () => {
                const session = project.sessions.find((candidate) => candidate.sessionId === sessionMenu.sessionId)!;
                setLockTarget({ scope: 'session', provider, slug: sessionSlug(session.sessionId), sessionId: session.sessionId, label: session.contactName || session.title });
                closeMenus();
              } : undefined}
          onDelete={project.sessions.some((session) => (
            session.sessionId === sessionMenu.sessionId && canDeleteSession(session)
          )) ? () => deleteSession(sessionMenu.sessionId, sessionMenu.key) : undefined}
        />
      )}
      {projectMenu && (
        <ProjectContextMenu
          project={project.sidebarFolder ? { cwd: project.sidebarFolder.cwd } : { slug: project.slug, provider }}
          x={projectMenu.x}
          y={projectMenu.y}
          onClose={closeMenus}
          onNewSession={createProjectSession}
          pinned={projectPin?.pinned === true}
          onTogglePin={projectPin && onToggleProjectPin ? () => {
            onToggleProjectPin(projectPinSlug(project), !projectPin.pinned);
            closeMenus();
          } : undefined}
          onEditAppearance={onEditFolderAppearance ? () => {
            closeMenus();
            onEditFolderAppearance({ slug: projectPinSlug(project), label: displayLabel, x: projectMenu.x, y: projectMenu.y });
          } : undefined}
          onRename={onProjectNameChanged ? () => { closeMenus(); setEditingProjectName(true); } : undefined}
          onResetName={onProjectNameChanged && displayLabel !== derivedLabel ? () => { closeMenus(); void renameProject(''); } : undefined}
          onLock={typeof window !== 'undefined' && window.claudeSessions?.chatLock && projectLockAllowed && (pageState?.indexedSessionCount ?? 0) > 0 ? () => {
            setLockTarget({ scope: 'project', provider, slug: project.slug, label: displayLabel, count: pageState?.indexedSessionCount });
            closeMenus();
          } : undefined}
          onForget={project.sidebarFolder || projectHideAllowed ? () => {
            closeMenus();
            try {
              if (project.sidebarFolder) removeSidebarFolder(provider, project.sidebarFolder.id);
              else hideSidebarProject(provider, project.slug, Math.max(0, ...project.sessions.map(session => session.mtime)));
            } catch (error) { window.alert(error instanceof Error ? error.message : t('removeSidebarFolder')); }
          } : undefined}
          onRemove={projectDeleteMenuAllowed ? removeProject : undefined}
        />
      )}
      {lockTarget ? <ChatLockDialog
        mode="create"
        target={lockTarget}
        onClose={() => setLockTarget(null)}
        onSuccess={() => {
          const target = lockTarget;
          setLockTarget(null);
          if (target.scope === 'project') onProjectRemoved(undefined, true);
          else if (target.sessionId) onSessionDeleted(`${provider}:${source}:${target.slug}:${target.sessionId}`, target.slug, target.sessionId);
        }}
      /> : null}
    </div>
  );
}

export default ProjectGroup;

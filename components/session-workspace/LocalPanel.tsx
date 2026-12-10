'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import folderStyles from './sidebar-folders.module.css';
import type { Project } from '@/lib/types';
import { useTranslations } from 'next-intl';
import type { Source } from '../ChatView';
import FixableErrorBlock from '../FixableErrorBlock';
import { LocalProjectGroup, projectActiveKey } from './LocalProjectGroup';
import { CollapseAllFoldersButton } from './CollapseAllFoldersButton';
import { projectMatchesCwd, type BuilderOpenRequest } from './ProjectGroup';
import { PinnedSessionsGroup } from './PinnedSessionsGroup';
import { useSessionPins } from './hooks/useSessionPins';
import type { ProjectPagingState } from './hooks/useSessionCatalog';
import { HoverScrollTitle } from './HoverScrollTitle';
import { SessionTitleSkeleton } from './SessionTitleSkeleton';
import { SessionActivityIndicator } from './SessionActivityIndicator';
import type { SidebarSession } from './pendingSessionRows';
import type { OpenChat, Provider } from './types';
import { useSidebarFolders } from './hooks/useSidebarFolders';
import { SidebarFolderDropTarget } from './SidebarFolderDropTarget';
import { LockedChatsPanel } from '../chat-lock/LockedChatsPanel';
import { useSessionForkInfo } from '../session-fork/useSessionForkInfo';
import type { ForkInfoMap } from '../session-fork/forkTree';
import { projectPinSlug, sessionProjectSlug, type SidebarProject } from './sidebarFolders';
import type { TaskNotificationSidebarRevealRequest } from './hooks/useRequestedSessionReveal';
import type { SessionAttention } from './hooks/useSessionAttention';
import { ProjectAppearancePopover, type FolderAppearanceTarget } from '../project-tags/ProjectAppearancePopover';
import { ProjectTagFilter } from '../project-tags/ProjectTagFilter';
import { useProjectTags } from '../project-tags/useProjectTags';
import { useProjectTagFilter } from '../project-tags/useProjectTagFilter';
import tagStyles from '../project-tags/project-tags.module.css';
import { effectiveTagFilter, folderTag, projectMatchesTagFilter, resolveFolderColor } from '@/lib/project-tags-shared';

/** Project pins are the outermost sidebar ordering rule. */
export function orderProjectsWithPinnedFirst(
  projects: readonly Project[] | null,
  pinsEnabled: boolean,
  projectPages?: ReadonlyMap<string, ProjectPagingState>,
): Project[] {
  if (!projects) return [];
  if (!pinsEnabled || !projectPages) return [...projects];
  const pinPage = (project: SidebarProject) => projectPages.get(projectPinSlug(project));
  const pinned = projects.filter((project) => pinPage(project)?.pinned)
    .sort((left, right) => (pinPage(left)?.pinRank ?? Number.MAX_SAFE_INTEGER)
      - (pinPage(right)?.pinRank ?? Number.MAX_SAFE_INTEGER) || left.slug.localeCompare(right.slug));
  if (!pinned.length) return [...projects];
  const pinnedSlugs = new Set(pinned.map((project) => project.slug));
  return [...pinned, ...projects.filter((project) => !pinnedSlugs.has(project.slug))];
}

function notificationRevealForProject(
  project: SidebarProject,
  request: TaskNotificationSidebarRevealRequest | null | undefined,
  provider: Provider,
  source: Source,
): TaskNotificationSidebarRevealRequest | null {
  if (!request || request.provider !== provider || request.source !== source) return null;
  return project.sessions.some((session) => (
    session.sessionId === request.sessionId && sessionProjectSlug(project, session) === request.slug
  )) ? request : null;
}

export function LocalPanel({
  projects,
  error,
  onRetry,
  emptyText,
  activeKey,
  openChat,
  provider,
  onNewSession,
  onSessionDeleted,
  onProjectNameChanged,
  onSessionNameChanged,
  onCatalogRefreshNeeded,
  onForkSession,
  onContinueSession,
  onProjectDirectoryDeleted,
  source = 'local',
  readOnly = false,
  showBuilderWorkspace = false,
  onOpenBuilder,
  showOpenbotWorkspace = false,
  onOpenOpenbot,
  activeCwd,
  workingSessionKeys,
  unseenFinishedSessionKeys,
  sessionAttention,
  onOpenPopup,
  unlocatedPendingSessions = [],
  pinsEnabled = false,
  projectPages,
  onLoadMoreSessions,
  onRetryLoadMoreSessions,
  onToggleProjectPin,
  onMoveProjectPin,
  pinsRefreshKey,
  notificationRevealRequest,
  onNotificationRevealHandled,
  onForkInfoChange,
  collapseAllSlot,
}: {
  projects: Project[] | null;
  error?: string | null;
  onRetry?: () => void;
  emptyText: string;
  activeKey: string | null;
  openChat: OpenChat;
  provider: Provider;
  onNewSession: (project: Project) => Promise<void>;
  onSessionDeleted: (key: string, slug: string, sessionId: string) => void;
  onProjectNameChanged?: (slug: string, label: string, derivedLabel: string) => void;
  /** `saved` marks the call made once the server stored the name (not the optimistic or reverted one). */
  onSessionNameChanged?: (key: string, slug: string, sessionId: string, title: string, derivedTitle: string, saved?: boolean) => void;
  onCatalogRefreshNeeded?: () => void;
  onForkSession?: (source: { provider: Provider; slug: string; sessionId: string; title: string }) => void;
  onContinueSession?: (source: { provider: Provider; slug: string; sessionId: string; title: string }) => void;
  onProjectDirectoryDeleted: (slug: string, source: Source, deletedSessionIds?: readonly string[], projectRemoved?: boolean) => void;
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
  /** Just-sent drafts whose project is not known yet; shown above the groups. */
  unlocatedPendingSessions?: readonly SidebarSession[];
  /** Show the Codex-style Pinned section and pin actions (CLI session lists only). */
  pinsEnabled?: boolean;
  projectPages?: ReadonlyMap<string, ProjectPagingState>;
  onLoadMoreSessions?: (slug: string) => void;
  onRetryLoadMoreSessions?: (slug: string) => void;
  onToggleProjectPin?: (slug: string, pinned: boolean) => void;
  onMoveProjectPin?: (slug: string, before: string | null) => void;
  pinsRefreshKey?: string | null;
  notificationRevealRequest?: TaskNotificationSidebarRevealRequest | null;
  onNotificationRevealHandled?: (requestId: number) => void;
  /** The open chat's header titles a fork the same way its sidebar row does. */
  onForkInfoChange?: (provider: Provider, info: ForkInfoMap) => void;
  /** Where the Collapse/Expand all control mounts; null while this panel is hidden. */
  collapseAllSlot?: HTMLElement | null;
}) {
  const t = useTranslations('sessionWorkspace');
  const tTags = useTranslations('projectTags');
  const pinsState = useSessionPins(provider, pinsEnabled, t('pinError'), pinsRefreshKey);
  const folders = useSidebarFolders(provider, projects, pinsEnabled, pinsRefreshKey, pinsState.resolvedSessions);
  const visibleProjects = folders.projects;
  const forkInfo = useSessionForkInfo(provider, visibleProjects, pinsEnabled);
  useEffect(() => onForkInfoChange?.(provider, forkInfo), [forkInfo, onForkInfoChange, provider]);
  const orderedProjects = useMemo(
    () => orderProjectsWithPinnedFirst(visibleProjects, pinsEnabled, projectPages),
    [pinsEnabled, projectPages, visibleProjects],
  );
  const tagSlugs = useMemo(() => orderedProjects.map(projectPinSlug), [orderedProjects]);
  const projectTags = useProjectTags(provider, pinsEnabled, tagSlugs);
  const tagFilter = useProjectTagFilter(provider);
  const [appearanceTarget, setAppearanceTarget] = useState<FolderAppearanceTarget | null>(null);
  const closeAppearance = useCallback(() => setAppearanceTarget(null), []);
  const activeTagFilter = useMemo(() => pinsEnabled && projectTags.loaded ? effectiveTagFilter(tagFilter.selected, projectTags.tags) : [],
    [pinsEnabled, projectTags.loaded, projectTags.tags, tagFilter.selected]);
  // Pin order stays on the whole list; a filter only decides what is drawn. The
  // open or requested conversation's folder stays, so it can't seem to vanish.
  const displayedProjects = useMemo(() => activeTagFilter.length ? orderedProjects.filter((project) => (
    projectMatchesTagFilter(projectTags.assignments.get(projectPinSlug(project)), activeTagFilter, projectTags.tags)
    || projectActiveKey(project, provider, source, activeKey) !== null
    || projectMatchesCwd(project, activeCwd)
    || notificationRevealForProject(project, notificationRevealRequest, provider, source) !== null
  )) : orderedProjects, [activeCwd, activeKey, activeTagFilter, notificationRevealRequest, orderedProjects, projectTags.assignments, projectTags.tags, provider, source]);
  const projectSlugs = useMemo(() => displayedProjects.map((project) => project.slug), [displayedProjects]);
  const pinnedProjects = useMemo(() => (pinsEnabled
    ? orderedProjects.filter((project) => projectPages?.get(projectPinSlug(project))?.pinned)
    : []), [orderedProjects, pinsEnabled, projectPages]);
  const pinOrder = onMoveProjectPin && pinnedProjects.length > 1 ? pinnedProjects.map(projectPinSlug) : null;
  // Only divides when unpinned folders follow the pinned group.
  const displayedPinned = displayedProjects.filter((project) => projectPages?.get(projectPinSlug(project))?.pinned);
  const lastPinnedSlug = pinsEnabled && displayedPinned.length < displayedProjects.length ? displayedPinned.at(-1)?.slug : undefined;
  const handleSessionDeleted = useCallback((key: string, slug: string, sessionId: string) => {
    pinsState.discardDeletedSession(slug, sessionId);
    folders.discardDeletedSession(slug, sessionId);
    onSessionDeleted(key, slug, sessionId);
  }, [folders.discardDeletedSession, onSessionDeleted, pinsState.discardDeletedSession]);
  const pendingRows = unlocatedPendingSessions.map((session) => (
    <div
      key={session.pendingDraftKey ?? session.sessionId}
      className={`session-item${activeKey === session.pendingDraftKey ? ' active' : ''}`}
    >
      {session.titlePending
        ? <SessionTitleSkeleton label={t('generatingSessionTitle')} />
        : <HoverScrollTitle className="session-title" text={session.title} />}
      <div className="session-meta"><SessionActivityIndicator /></div>
    </div>
  ));
  const protectedPanel = <LockedChatsPanel
    provider={provider}
    activeKey={activeKey}
    openChat={openChat}
    onChanged={onCatalogRefreshNeeded}
    onActiveLockRevoked={(target, scope) => {
      if (scope === 'project') onProjectDirectoryDeleted(target.slug, source, undefined, true);
      // Relocking hides the decrypted row but does not delete the provider
      // session. Preserve its pin/placement so a later unlock restores the
      // user's organization; only a successful DELETE uses handleSessionDeleted.
      else onSessionDeleted(`${target.provider}:${source}:${target.slug}:${target.sessionId}`, target.slug, target.sessionId);
    }}
  />;
  if (projects === null) return <>{protectedPanel}{pendingRows}<div className="loading">{t('loading')}</div></>;
  if (error && !projects.length && !visibleProjects?.length) {
    return (
      <>{protectedPanel}<FixableErrorBlock
        message={error}
        provider={provider}
        context={{
          message: error,
          operation: 'Load session list',
          provider,
          source,
        }}
        onRetry={onRetry}
        compact
      /></>
    );
  }
  if (!visibleProjects?.length && !pendingRows.length) return <>{protectedPanel}{emptyText ? <div className="loading">{emptyText}</div> : null}</>;

  return (
    <>
      {collapseAllSlot && projectSlugs.length ? <CollapseAllFoldersButton provider={provider} slugs={projectSlugs} slot={collapseAllSlot} /> : null}
      {collapseAllSlot && pinsEnabled && projectTags.loaded ? <ProjectTagFilter slot={collapseAllSlot} tags={projectTags.tags} selected={activeTagFilter} onToggle={tagFilter.toggle} onClear={tagFilter.clear} /> : null}
      {appearanceTarget ? <ProjectAppearancePopover target={appearanceTarget} provider={provider} tags={projectTags.tags} assignment={projectTags.assignments.get(appearanceTarget.slug)} onClose={closeAppearance} /> : null}
      {protectedPanel}
      {pendingRows}
      {pinsEnabled ? (
        <PinnedSessionsGroup
          projects={projects}
          pinsState={pinsState}
          provider={provider}
          source={source}
          activeKey={activeKey}
          openChat={openChat}
          readOnly={readOnly}
          workingSessionKeys={workingSessionKeys}
          unseenFinishedSessionKeys={unseenFinishedSessionKeys}
          sessionAttention={sessionAttention}
        />
      ) : null}
      {activeTagFilter.length && !displayedProjects.length ? (
        <div className={tagStyles.emptyFilter}>
          {tTags('noMatch')}
          <button type="button" onClick={tagFilter.clear}>{tTags('clearFilter')}</button>
        </div>
      ) : null}
      {displayedProjects.map((p) => {
        const pinSlug = projectPinSlug(p);
        const projectPin = pinsEnabled ? projectPages?.get(pinSlug) : undefined;
        const tag = pinsEnabled ? folderTag(projectTags.assignments.get(pinSlug), projectTags.tags) : undefined;
        return (
        <Fragment key={`${provider}:${p.slug}`}>
        <SidebarFolderDropTarget provider={provider} folderId={p.slug} pinSlug={pinSlug} enabled={pinsEnabled} onMove={folders.move}
          pinOrder={pinOrder?.includes(pinSlug) ? pinOrder : undefined} onMovePin={onMoveProjectPin}>
        <LocalProjectGroup
          key={`${provider}:${p.slug}`}
          project={p}
          dragEnabled={pinsEnabled}
          activeKey={projectActiveKey(p, provider, source, activeKey)}
          openChat={openChat}
          provider={provider}
          onNewSession={onNewSession}
          onSessionDeleted={handleSessionDeleted}
          onForkSession={onForkSession}
          forkInfo={forkInfo}
          onContinueSession={onContinueSession}
          source={source}
          readOnly={readOnly}
          showBuilderWorkspace={showBuilderWorkspace}
          onOpenBuilder={onOpenBuilder}
          showOpenbotWorkspace={showOpenbotWorkspace}
          onOpenOpenbot={onOpenOpenbot}
          activeCwd={projectMatchesCwd(p, activeCwd) ? activeCwd : undefined}
          workingSessionKeys={workingSessionKeys}
          unseenFinishedSessionKeys={unseenFinishedSessionKeys}
          sessionAttention={sessionAttention}
          onOpenPopup={onOpenPopup}
          onProjectDirectoryDeleted={onProjectDirectoryDeleted}
          onProjectNameChanged={onProjectNameChanged}
          onSessionNameChanged={onSessionNameChanged}
          onCatalogRefreshNeeded={onCatalogRefreshNeeded}
          isSessionPinned={pinsEnabled ? pinsState.isPinned : undefined}
          onToggleSessionPin={pinsEnabled ? pinsState.setPinned : undefined}
          pageState={projectPages?.get(p.slug)}
          projectPin={projectPin}
          pinReorderEnabled={pinOrder?.includes(pinSlug) === true}
          onToggleProjectPin={projectPin ? onToggleProjectPin : undefined}
          folderColor={pinsEnabled ? resolveFolderColor(projectTags.assignments.get(pinSlug), projectTags.tags) ?? undefined : undefined}
          folderTagName={tag?.name}
          folderTagColor={tag?.color}
          onEditFolderAppearance={pinsEnabled ? setAppearanceTarget : undefined}
          onLoadMoreSessions={onLoadMoreSessions}
          onRetryLoadMoreSessions={onRetryLoadMoreSessions}
          notificationRevealRequest={notificationRevealForProject(p, notificationRevealRequest, provider, source)}
          onNotificationRevealHandled={onNotificationRevealHandled}
        />
        </SidebarFolderDropTarget>
        {p.slug === lastPinnedSlug ? <div role="separator" className={folderStyles.pinnedDivider} /> : null}
        </Fragment>
        );
      })}
    </>
  );
}

export default LocalPanel;

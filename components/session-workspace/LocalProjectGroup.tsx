'use client';
import { memo, useCallback, type ComponentProps } from 'react';
import { sessionProjectSlug, type SidebarProject } from './sidebarFolders';
import { ProjectGroup } from './ProjectGroup';
import { setSidebarProjectsCollapsed } from './hooks/useSidebarCollapsedProjects';
import type { Source } from '../ChatView';
import type { Project } from '@/lib/types';
import type { Provider } from './types';
import type { SidebarSession } from './pendingSessionRows';

/** ProjectGroup only uses selection keys belonging to this project, including
 * draft keys that have not acquired a durable provider/session identity yet. */
export function projectActiveKey(project: SidebarProject, provider: Provider, source: Source, activeKey: string | null): string | null {
  if (!activeKey) return null;
  return (!project.sidebarGrouped && activeKey.startsWith(`${provider}:${source}:${project.slug}:`))
    || project.sessions.some(session => `${provider}:${source}:${sessionProjectSlug(project, session)}:${session.sessionId}` === activeKey || (session as SidebarSession).pendingDraftKey === activeKey)
    ? activeKey : null;
}
type Props = Omit<ComponentProps<typeof ProjectGroup>, 'onProjectRemoved' | 'onProjectNameChanged'> & {
  onProjectDirectoryDeleted: (slug: string, source: Source, deletedSessionIds?: readonly string[], projectRemoved?: boolean) => void;
  onProjectNameChanged?: (slug: string, label: string, derivedLabel: string) => void;
};
/** Bind row callbacks once per project. Parent updates are required for changed
 * projects/selection; this boundary leaves all other project rows untouched. */
export const LocalProjectGroup = memo(function LocalProjectGroup({ onProjectDirectoryDeleted, onProjectNameChanged, ...props }: Props) {
  const slug = props.project.slug, source = props.source ?? 'local';
  const provider = props.provider;
  const remove = useCallback((deletedSessionIds?: readonly string[], projectRemoved = true) => {
    // A deleted or locked project must not leave its path behind in localStorage.
    if (projectRemoved) setSidebarProjectsCollapsed(provider, [slug], false);
    onProjectDirectoryDeleted(slug, source, deletedSessionIds, projectRemoved);
  }, [onProjectDirectoryDeleted, provider, slug, source]);
  const rename = useCallback((label: string, derivedLabel: string) => onProjectNameChanged?.(slug, label, derivedLabel), [onProjectNameChanged, slug]);
  return <ProjectGroup {...props} onProjectRemoved={remove} onProjectNameChanged={onProjectNameChanged ? rename : undefined} />;
});

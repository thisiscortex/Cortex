import { getEngine } from '@/lib/engines';
import type { EngineKind } from '@/lib/engines/types';
import {
  createProjectTag,
  deleteProjectTag,
  ProjectTagError,
  readProjectTagAssignments,
  readProjectTags,
  setProjectTagAssignment,
  updateProjectTag,
} from '@/lib/project-tags';
import { CortexToolError, type CortexToolArguments } from './contract';
import { requestSidebarCommand } from './sidebar';

/** Folder colors and category (tag) edits. Writes the same store as the sidebar's "Color and tag" popover. */
function assertProjectExists(provider: EngineKind, slug: string): void {
  if (!getEngine(provider).listProjects().some((project) => project.slug === slug)) {
    throw new CortexToolError('project_not_found', 'The exact project slug is not in the provider catalog.', 404);
  }
}

/** The store is authoritative; asking the open workspace to reread is best effort. */
async function refreshWorkspace(): Promise<boolean> {
  try {
    await requestSidebarCommand({ action: 'refresh_tags' });
    return true;
  } catch {
    return false;
  }
}

export async function mutateProjectTags(tool: string, args: CortexToolArguments): Promise<Record<string, unknown>> {
  try {
    if (tool === 'project_tag_list') {
      const provider = args.provider as EngineKind | undefined;
      const slug = args.slug === undefined ? undefined : String(args.slug);
      const tags = readProjectTags();
      if (!provider || !slug) return { tags };
      assertProjectExists(provider, slug);
      return { tags, provider, slug, assignment: readProjectTagAssignments(provider, [slug])[slug] ?? null };
    }
    if (tool === 'project_tag_create') {
      const tag = createProjectTag({ name: args.name, color: args.color });
      return { tag, tags: readProjectTags(), refreshed: await refreshWorkspace() };
    }
    if (tool === 'project_tag_update') {
      const tag = updateProjectTag(args.tagId, { name: args.name, color: args.color });
      return { tag, tags: readProjectTags(), refreshed: await refreshWorkspace() };
    }
    if (tool === 'project_tag_delete') {
      deleteProjectTag(args.tagId);
      return { deleted: true, tags: readProjectTags(), refreshed: await refreshWorkspace() };
    }
    if (tool === 'project_appearance_set') {
      const provider = args.provider as EngineKind;
      const slug = String(args.slug);
      if (args.color === undefined && args.tagId === undefined) {
        throw new CortexToolError('invalid_arguments', 'Provide color, tagId, or null to clear one of them.');
      }
      assertProjectExists(provider, slug);
      setProjectTagAssignment(provider, slug, { color: args.color, tagId: args.tagId });
      const assignment = readProjectTagAssignments(provider, [slug])[slug] ?? null;
      const wantsColor = args.color === undefined ? undefined : args.color === null ? undefined : String(args.color).toLowerCase();
      if (wantsColor && assignment?.color !== wantsColor) {
        throw new CortexToolError('project_appearance_readback_failed', 'The folder color readback did not match.', 502);
      }
      if (args.tagId !== undefined && (assignment?.tagId ?? null) !== args.tagId) {
        throw new CortexToolError('project_appearance_readback_failed', 'The folder tag readback did not match.', 502);
      }
      return { provider, slug, assignment, refreshed: await refreshWorkspace() };
    }
  } catch (error) {
    if (error instanceof CortexToolError) throw error;
    if (error instanceof ProjectTagError) throw new CortexToolError('project_tag_failed', error.message, error.status);
    throw error;
  }
  throw new CortexToolError('unknown_tool', 'Unknown project tag tool.', 404);
}

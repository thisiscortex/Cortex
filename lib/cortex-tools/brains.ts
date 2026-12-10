import type { EngineKind } from '@/lib/engines/types';
import { CortexToolError, type CortexToolArguments } from './contract';
import { listPerspectives, readPerspective, deletePerspective, updatePerspective, duplicatePerspective, readPerspectiveAvatar, savePerspectiveAvatar } from '@/lib/perspectives/store';
import { readBrainEditor, writeBrainEditor } from '@/lib/perspectives/editor';
import { startBrainRebuild, BrainRebuildError } from '@/lib/perspectives/rebuild';
import { readBrainPreferences, writeBrainPreferences } from '@/lib/perspectives/preferences';
import { readBrainSelection, setBrainSelection } from '@/lib/perspectives/session';
import { scanYoutubeChannel, resolveYoutubeSource } from '@/lib/perspectives/youtube';
import { startBrainBuild, startBrainMedia, readBrainBuild, listBrainBuilds, cancelBrainBuild, type BrainBuildAuthority } from '@/lib/perspectives/jobs';
import { brainJobOwnerKey } from '@/lib/perspectives/job-owner';
import { activeTurnSnapshot } from '@/lib/turn-control-registry';
import type { PerspectiveManifest, PerspectiveRef } from '@/lib/perspectives/types';

function pin(id: string) {
  const preferences = readBrainPreferences();
  writeBrainPreferences({ pinnedIds: [...new Set([...preferences.pinnedIds, id])].slice(-100) });
}
function existing(id: string) {
  const stored = readPerspective(id);
  if (!stored) throw new CortexToolError('brain_not_found', 'Brain not found.', 404);
  return stored;
}

function selectionReadback(selection: ReturnType<typeof readBrainSelection>) {
  return { ...selection, timeline: selection.timeline.map(({ selectedAt, perspective }) => ({
    selectedAt, perspective: perspective ? { id: perspective.id, revision: perspective.revision, name: perspective.name, avatarFile: perspective.avatarFile, avatarVersion: perspective.avatarVersion } : null,
  })) };
}

/** Only fixed Brain operations enter here, after strict transport validation. */
export async function controlBrains(tool: string, args: CortexToolArguments, authority: BrainBuildAuthority & { provider?: EngineKind }) {
  if (!authority.isActive()) throw new CortexToolError('turn_ended', 'The authorizing turn ended.', 403);
  const id = args.id as string;
  const provider = activeTurnSnapshot(authority.turnId)?.provider ?? authority.provider;
  const jobAuthority = provider ? { ...authority, ownerKey: brainJobOwnerKey(provider, authority.sessionId), source: 'mcp' as const } : authority;
  try {
    switch (tool) {
      case 'brain_list': {
        const query = String(args.query || '').toLocaleLowerCase();
        const rows = listPerspectives().filter(row => (!query || `${row.name} ${row.summary} ${row.domains.join(' ')}`.toLocaleLowerCase().includes(query))
          && (args.category === undefined || row.categories.includes(args.category as PerspectiveManifest['categories'][number]))
          && (args.builtIn === undefined || !!row.builtIn === args.builtIn));
        const offset = Number(args.offset || 0), limit = Number(args.limit || 25);
        // List remains metadata-only so 100 profiles cannot overflow the response budget.
        return { total: rows.length, offset, brains: rows.slice(offset, offset + limit).map(({ id, name, summary, categories, revision, builtIn, sourceCount, avatarVersion }) => ({ id, name, summary, categories, revision, builtIn: !!builtIn, sourceCount, avatarVersion })) };
      }
      case 'brain_read': {
        const stored = existing(id);
        return { perspective: stored.manifest, markdown: stored.markdown,
          sources: stored.sources.map(({ id, kind, title, url, chars }) => ({ id, kind, title, url, chars })) };
      }
      case 'brain_editor_read': return readBrainEditor(args as { id: string; revision?: number; fileId?: string; offset?: number; limit?: number });
      case 'brain_editor_save': return writeBrainEditor(args as { id: string; revision: number; fileId: string; content: string }, { isActive: authority.isActive });
      case 'brain_update': {
        const { id: _id, revision: _revision, ...patch } = args;
        return { perspective: updatePerspective(id, args.revision as number, patch) };
      }
      case 'brain_duplicate': {
        const perspective = duplicatePerspective(id, args.name as string | undefined, args.revision as number | undefined);
        pin(perspective.id);
        return { perspective };
      }
      case 'brain_delete': {
        const stored = existing(id);
        if (stored.manifest.builtIn) throw new CortexToolError('brain_read_only', 'Default Brains are read-only.', 409);
        if (!deletePerspective(id)) throw new CortexToolError('brain_delete_failed', 'Brain could not be deleted.', 409);
        const preferences = readBrainPreferences();
        writeBrainPreferences({ pinnedIds: preferences.pinnedIds.filter(value => value !== id) });
        return { id, deleted: true };
      }
      case 'brain_avatar_get': {
        existing(id);
        const avatar = readPerspectiveAvatar(id);
        // Binary data uses the validated same-origin image route, avoiding a >1MiB MCP response.
        return { id, available: !!avatar, url: avatar ? `/api/perspectives/${encodeURIComponent(id)}/avatar` : null,
          mimeType: avatar?.mimeType, bytes: avatar?.bytes.byteLength, version: existing(id).manifest.avatarVersion };
      }
      case 'brain_avatar_set': {
        existing(id);
        const bytes = Buffer.from(args.dataBase64 as string, 'base64');
        const perspective = savePerspectiveAvatar(id, { bytes, mimeType: args.mimeType as 'image/jpeg' | 'image/png' | 'image/webp' });
        if (!perspective) throw new CortexToolError('brain_invalid_avatar', 'Avatar must be JPEG, PNG or WebP with matching image bytes, at most 1 MiB.');
        return { perspective };
      }
      case 'brain_selection_get':
        return selectionReadback(readBrainSelection(args.provider as EngineKind, args.slug as string, args.conversationId as string, {
          before: args.historyBefore as number | undefined, after: args.historyAfter as number | undefined,
          cursor: args.historyCursor as string | undefined, limit: args.historyLimit as number | undefined,
        }));
      case 'brain_selection_set':
        return selectionReadback(setBrainSelection(args.provider as EngineKind, args.slug as string, args.conversationId as string, args.ref as PerspectiveRef | null));
      case 'brain_preferences_get': return { preferences: readBrainPreferences() };
      case 'brain_preferences_set': return { preferences: writeBrainPreferences(args as { pinnedIds?: string[]; view?: 'list' | 'categories' }) };
      case 'brain_youtube_scan': return { scan: await scanYoutubeChannel(args.channelUrl as string) };
      case 'brain_youtube_resolve': return { source: await resolveYoutubeSource(args.url as string) };
      case 'brain_build_start': return { operation: startBrainBuild(jobAuthority, args) };
      case 'brain_build_status': return args.jobId ? { operation: readBrainBuild(jobAuthority, args) }
        : { operations: listBrainBuilds(jobAuthority).map(operation => ({ ...operation, failures: operation.failures?.slice(0, 3), perspective: operation.perspective ? { id: operation.perspective.id, revision: operation.perspective.revision, name: operation.perspective.name } : undefined })) };
      case 'brain_build_cancel': return { operation: cancelBrainBuild(jobAuthority, args) };
      case 'brain_rebuild_start': return { operation: startBrainRebuild(jobAuthority, args) };
      case 'brain_media_transcribe': return { operation: startBrainMedia(jobAuthority, args) };
      default: throw new CortexToolError('unknown_tool', 'Unknown Brain tool.');
    }
  } catch (error) {
    if (error instanceof CortexToolError) throw error;
    if (error instanceof BrainRebuildError) throw new CortexToolError(error.code, error.message, error.status);
    const status = (error as { status?: number })?.status;
    // Filesystem/backend errors may include paths or credentials; expose domain errors only.
    const message = error instanceof Error && !('code' in error) ? error.message : 'The Brain operation failed.';
    throw new CortexToolError('brain_operation_failed', message, status || 400);
  }
}

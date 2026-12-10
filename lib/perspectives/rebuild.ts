import { PERSPECTIVE_ID_RE } from './types';
import { readPerspective, readPerspectiveSourceTranscripts } from './store';
import { startPreparedBrainBuild, type BrainBuildAuthority } from './jobs';

export class BrainRebuildError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'brain_operation_failed') { super(message); }
}
function failure(message: string, status = 400, code = 'brain_operation_failed'): never { throw new BrainRebuildError(message, status, code); }

/** One exact read-time snapshot, shared by UI and MCP; never silently slices evidence. */
export function startBrainRebuild(authority: BrainBuildAuthority, args: Record<string, unknown>) {
  if (!authority.isActive()) failure('The authorizing turn ended.', 403);
  if (Object.keys(args).some(key => !['id', 'revision', 'requestId', 'sourceIds'].includes(key))) failure('Unexpected Brain rebuild field.');
  const { id, revision, requestId, sourceIds } = args;
  if (typeof id !== 'string' || !PERSPECTIVE_ID_RE.test(id)) failure('Invalid Brain id.');
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(requestId)) failure('A valid requestId is required.');
  if (revision !== undefined && (!Number.isSafeInteger(revision) || Number(revision) < 1)) failure('Invalid Brain revision.');
  if (sourceIds !== undefined && (!Array.isArray(sourceIds) || sourceIds.length < 1 || sourceIds.length > 20
    || sourceIds.some(value => typeof value !== 'string' || !value || value.length > 512 || /[\x00-\x1f\x7f]/.test(value))
    || new Set(sourceIds).size !== sourceIds.length)) failure('Choose between 1 and 20 unique source IDs.');
  const stored = readPerspective(id);
  if (!stored) failure('Brain not found.', 404, 'brain_not_found');
  if (revision !== undefined && stored.manifest.revision !== revision) failure('Brain revision is no longer available.', 409);
  const expected = stored.manifest.revision;
  const all = readPerspectiveSourceTranscripts(id, expected);
  if (!all.length) failure('This Brain has no saved source transcripts to rebuild.', 409, 'brain_no_sources');
  if (new Set(all.map(source => source.id)).size !== all.length) failure('Brain source IDs are not unique.', 409);
  if (sourceIds === undefined && all.length > 20) failure('This Brain has more than 20 sources. Select sourceIds explicitly.');
  const byId = new Map(all.map(source => [source.id, source]));
  const ids = sourceIds as string[] | undefined ?? all.map(source => source.id);
  const selected = ids.map(sourceId => {
    const source = byId.get(sourceId);
    if (!source) failure('A selected source is no longer available.', 409);
    return { ...source };
  });
  if (readPerspective(id)?.manifest.revision !== expected) failure('Brain changed while preparing the rebuild. Reload and try again.', 409);
  if (!authority.isActive()) failure('The authorizing turn ended.', 403);
  return startPreparedBrainBuild(authority, requestId, {
    input: { kind: 'manual', name: stored.manifest.name, categories: stored.manifest.categories, sources: selected },
    origin: { id, revision: expected, sourceIds: ids },
  });
}

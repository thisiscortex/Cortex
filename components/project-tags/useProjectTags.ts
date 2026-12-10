'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { EngineKind } from '@/lib/engines/types';
import type { ProjectTagAssignment, ProjectTagSummary } from '@/lib/project-tags-shared';

type AssignmentMap = ReadonlyMap<string, ProjectTagAssignment>;
interface Snapshot {
  tags: readonly ProjectTagSummary[];
  tagsLoaded: boolean;
  assignments: Partial<Record<EngineKind, AssignmentMap>>;
  /** Bumped when a change outside one folder's row, like deleting a tag, needs a reread. */
  generation: number;
}

const EMPTY_ASSIGNMENTS: AssignmentMap = new Map();
let snapshot: Snapshot = { tags: [], tagsLoaded: false, assignments: {}, generation: 0 };
const listeners = new Set<() => void>();
let tagsRequest: Promise<void> | null = null;
let writes: Promise<unknown> = Promise.resolve();
let pendingWrites = 0;
const readSequence: Partial<Record<EngineKind, number>> = {};

function publish(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function request<T>(url: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof value?.error === 'string' ? value.error : 'Could not update the tag.');
  return value as T;
}

/** Writes run one at a time, so a dragged color can't land out of order. */
function enqueue<T>(run: () => Promise<T>): Promise<T> {
  pendingWrites += 1;
  const result = writes.then(run, run);
  writes = result.catch(() => undefined).finally(() => { pendingWrites -= 1; });
  return result;
}

function reportFailure(error: unknown) {
  window.alert(error instanceof Error ? error.message : 'Could not update the tag.');
}

function loadTags() {
  tagsRequest ??= request<{ tags: ProjectTagSummary[] }>('/api/project-tags', 'GET')
    .then(({ tags }) => publish({ tags, tagsLoaded: true }))
    .catch(() => { /* The sidebar stays unfiltered and retries on the next mount. */ })
    .finally(() => { tagsRequest = null; });
  return tagsRequest;
}

/** Rereads tags and every folder's color after a change made outside this window's own controls, like the Cortex MCP. */
export function refreshProjectTags(): void {
  void loadTags();
  publish({ generation: snapshot.generation + 1 });
}

async function changeTags(method: string, body: unknown, reread = false): Promise<boolean> {
  try {
    const { tags } = await enqueue(() => request<{ tags: ProjectTagSummary[] }>('/api/project-tags', method, body));
    publish({ tags, tagsLoaded: true, ...(reread ? { generation: snapshot.generation + 1 } : {}) });
    return true;
  } catch (error) {
    reportFailure(error);
    return false;
  }
}

export const createProjectTag = (name: string, color: string) => changeTags('POST', { name, color });
export const updateProjectTag = (id: string, patch: { name?: string; color?: string }) => changeTags('PATCH', { id, ...patch });
export const deleteProjectTag = (id: string) => changeTags('DELETE', { id }, true);

/** Shows at once and rolls back if the store refuses. `null` clears a field. */
export async function setFolderAppearance(
  provider: EngineKind,
  slug: string,
  patch: { tagId?: string | null; color?: string | null },
): Promise<void> {
  const replace = (assignment: ProjectTagAssignment | undefined) => {
    const next = new Map(snapshot.assignments[provider] ?? EMPTY_ASSIGNMENTS);
    if (assignment) next.set(slug, assignment); else next.delete(slug);
    publish({ assignments: { ...snapshot.assignments, [provider]: next } });
  };
  const previous = snapshot.assignments[provider]?.get(slug);
  const merged = { ...previous, ...patch };
  const optimistic: ProjectTagAssignment = {
    ...(merged.tagId ? { tagId: merged.tagId } : {}),
    ...(merged.color ? { color: merged.color } : {}),
  };
  replace(optimistic.tagId || optimistic.color ? optimistic : undefined);
  try {
    const { assignment } = await enqueue(() => request<{ assignment: ProjectTagAssignment }>(
      '/api/project-tags/assignments', 'PUT', { provider, slug, ...patch },
    ));
    replace(assignment.tagId || assignment.color ? assignment : undefined);
    if (patch.tagId !== undefined) void loadTags();
  } catch (error) {
    replace(previous);
    reportFailure(error);
  }
}

async function loadAssignments(provider: EngineKind, slugs: readonly string[]) {
  const sequence = (readSequence[provider] ?? 0) + 1;
  readSequence[provider] = sequence;
  try {
    const { assignments } = await request<{ assignments: Record<string, ProjectTagAssignment> }>(
      '/api/project-tags/assignments', 'POST', { provider, slugs },
    );
    if (readSequence[provider] !== sequence) return;
    // A read that overlapped a write may predate it, so it is taken again afterwards.
    if (pendingWrites > 0) {
      void writes.then(() => publish({ generation: snapshot.generation + 1 }));
      return;
    }
    publish({ assignments: { ...snapshot.assignments, [provider]: new Map(Object.entries(assignments)) } });
  } catch { /* Folders show without colors until the next catalog change. */ }
}

/** Tags are shared by every provider; a folder's tag and color belong to one provider. */
export function useProjectTags(provider: EngineKind, enabled: boolean, slugs: readonly string[]) {
  const state = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  const slugKey = useMemo(() => JSON.stringify([...new Set(slugs)].sort()), [slugs]);
  useEffect(() => { if (enabled && !snapshot.tagsLoaded) void loadTags(); }, [enabled]);
  useEffect(() => {
    if (enabled) void loadAssignments(provider, JSON.parse(slugKey) as string[]);
  }, [enabled, provider, slugKey, state.generation]);
  const assignments = state.assignments[provider];
  return {
    tags: state.tags,
    assignments: assignments ?? EMPTY_ASSIGNMENTS,
    // Filtering before both arrive would blank the sidebar for a moment.
    loaded: state.tagsLoaded && assignments !== undefined,
  };
}

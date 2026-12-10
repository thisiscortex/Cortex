import type { Project, ProjectSession } from '@/lib/types';
import type { Provider } from './types';

/**
 * A local session whose first turn is still being created. The sidebar shows
 * it from the moment the user sends, long before the provider's own
 * transcript reaches the session catalog.
 */
export interface PendingSessionRow {
  readonly draftKey: string;
  readonly provider: Provider;
  readonly title: string;
  readonly startedAt: number;
  /** Project slug and cwd, known once `/api/session/new` publishes its turn. */
  readonly slug: string | null;
  readonly cwd: string | null;
  /** Durable provider id, known once the provider reports a resumable session. */
  readonly sessionId: string | null;
  readonly settledAt: number | null;
  /** The route is generating this session's title; show a skeleton, not `title`. */
  readonly titlePending: boolean;
  /** The title the route just applied; shown until the catalog lists it. */
  readonly generatedTitle: string | null;
}

/**
 * A sidebar row; `pendingDraftKey` marks a row still owned by a draft and
 * `titlePending` one whose generated title has not reached the catalog yet.
 */
export type SidebarSession = ProjectSession & { readonly pendingDraftKey?: string; readonly titlePending?: boolean };

const PENDING_SESSION_ID_PREFIX = 'pending:';

/** True for a pending row whose provider session id is not known yet. */
export function isUnidentifiedPendingSession(session: ProjectSession): boolean {
  return session.sessionId.startsWith(PENDING_SESSION_ID_PREFIX);
}

function sidebarSession(row: PendingSessionRow): SidebarSession {
  return {
    sessionId: row.sessionId ?? `${PENDING_SESSION_ID_PREFIX}${row.draftKey}`,
    title: row.generatedTitle ?? row.title,
    mtime: row.startedAt,
    pendingDraftKey: row.draftKey,
    titlePending: row.titlePending,
  };
}

// Mirrors the catalog's labels closely enough for the moments before the
// catalog itself lists a brand-new project; the catalog label then replaces it.
function fallbackProjectLabel(provider: Provider, slug: string, cwd: string | null): string {
  if (provider === 'claude' || !cwd) return slug.replace(/^-/, '').split('-').slice(-2).join('/') || slug;
  return cwd.split(/[\\/]/).filter(Boolean).pop() || cwd;
}

/**
 * Overlays pending rows onto the catalog. Each row owned by an active draft
 * stays first in its project and keeps that project first, even after the
 * catalog recognizes its durable session. Rows without a project yet are
 * returned as `unlocated`.
 */
export function mergePendingSessionRows(
  projects: Project[] | null,
  rows: readonly PendingSessionRow[],
  provider: Provider,
): { projects: Project[] | null; unlocated: SidebarSession[] } {
  const own = rows.filter((row) => row.provider === provider);
  if (!own.length) return { projects, unlocated: [] };
  const unlocated = own.filter((row) => !row.slug).map(sidebarSession);
  if (unlocated.length === own.length) return { projects, unlocated };
  let merged = projects ? [...projects] : [];
  // `usePendingSessionRows.begin` keeps newest drafts first. Each merge below
  // prepends its row/project, so walk oldest-to-newest to preserve that public
  // order when several first turns are active concurrently.
  for (const row of [...own].reverse()) {
    if (!row.slug) continue;
    const index = merged.findIndex((project) => project.slug === row.slug);
    const existing = index >= 0 ? merged[index] : null;
    const listed = row.sessionId ? existing?.sessions.find((session) => session.sessionId === row.sessionId) : undefined;
    if (existing && listed) {
      const pending = {
        ...listed,
        title: row.generatedTitle ?? listed.title,
        pendingDraftKey: row.draftKey,
        titlePending: row.titlePending,
      } as SidebarSession;
      const project = { ...existing, sessions: [pending, ...existing.sessions.filter((session) => session !== listed)] };
      merged = [project, ...merged.filter((_, candidate) => candidate !== index)];
      continue;
    }
    const project: Project = existing
      ? { ...existing, sessions: [sidebarSession(row), ...existing.sessions] }
      : { slug: row.slug, label: fallbackProjectLabel(provider, row.slug, row.cwd), sessions: [sidebarSession(row)] };
    merged = [project, ...merged.filter((_, candidate) => candidate !== index)];
  }
  return { projects: projects === null && !merged.length ? null : merged, unlocated };
}

/** Whether the conversation open as `draftKey` or `sessionId` still waits for its generated title. */
export function sessionTitlePending(
  rows: readonly PendingSessionRow[],
  draftKey: string | null,
  sessionId: string | null,
): boolean {
  return rows.some((row) => row.titlePending
    && ((draftKey !== null && row.draftKey === draftKey) || (sessionId !== null && row.sessionId === sessionId)));
}

/** The generated title for the conversation open as `draftKey` or `sessionId`, until the catalog has it. */
export function pendingGeneratedTitle(
  rows: readonly PendingSessionRow[],
  draftKey: string | null,
  sessionId: string | null,
): string | null {
  const row = rows.find((candidate) => candidate.generatedTitle
    && ((draftKey !== null && candidate.draftKey === draftKey) || (sessionId !== null && candidate.sessionId === sessionId)));
  return row?.generatedTitle ?? null;
}

/**
 * Whether the catalog now lists the row's durable session — with the row's
 * generated title, when it has one, so the row's overlay can yield to it.
 */
export function catalogListsPendingRow(projects: Project[] | null, row: PendingSessionRow): boolean {
  if (!projects || !row.slug || !row.sessionId) return false;
  return projects.some((project) => project.slug === row.slug
    && project.sessions.some((session) => session.sessionId === row.sessionId
      && (row.generatedTitle === null || session.title === row.generatedTitle)));
}

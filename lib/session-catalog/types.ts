import type { EngineKind } from '@/lib/engines/types';
import type { Project } from '@/lib/types';

export const SESSION_CATALOG_SCHEMA_VERSION = 1 as const;
export const SESSION_CATALOG_SHARD_ROWS = 500;
export const SESSION_CATALOG_PROJECT_PROJECTION_VERSION = 1 as const;
export const SESSION_CATALOG_PROJECT_PAGE_SIZE = 5 as const;

export interface SessionCatalogRow {
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly slug: string;
  readonly projectLabel: string;
  readonly derivedProjectLabel?: string;
  readonly sessionId: string;
  readonly title: string;
  readonly derivedTitle?: string;
  readonly updatedAt: number;
  readonly contactName?: string;
}

export interface SessionCatalogCoverage {
  readonly complete: boolean;
  readonly scannedRows: number;
  readonly source: 'provider-metadata';
}

export interface SessionCatalogSnapshot {
  readonly schemaVersion: typeof SESSION_CATALOG_SCHEMA_VERSION;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly createdAt: number;
  readonly rows: readonly SessionCatalogRow[];
  readonly coverage: SessionCatalogCoverage;
}

export interface SessionCatalogProjectHead {
  readonly slug: string;
  readonly projectLabel: string;
  readonly derivedProjectLabel?: string;
  readonly sessions: readonly SessionCatalogRow[];
  /** Visible rows in this snapshot, not an authoritative provider total when coverage is partial. */
  readonly indexedSessionCount: number;
  readonly nextCursor: string | null;
  readonly pinned: boolean;
  readonly pinRank: number | null;
  /** Full indexed-project capability; Antigravity imports are read-only. */
  readonly projectWritable: boolean;
  readonly messengerAccountLabel?: string;
}

export interface SessionCatalogProjectHeads {
  readonly projectionVersion: typeof SESSION_CATALOG_PROJECT_PROJECTION_VERSION;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly projects: readonly SessionCatalogProjectHead[];
  readonly coverage: SessionCatalogCoverage;
}

export interface SessionCatalogProjectPage {
  readonly projectionVersion: typeof SESSION_CATALOG_PROJECT_PROJECTION_VERSION;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly slug: string;
  readonly sessions: readonly SessionCatalogRow[];
  readonly indexedSessionCount: number;
  readonly nextCursor: string | null;
  readonly coverage: SessionCatalogCoverage;
}

export interface SessionCatalogResolveRef {
  readonly slug?: string;
  readonly sessionId: string;
}

export interface SessionCatalogResolvedRows {
  readonly projectionVersion: typeof SESSION_CATALOG_PROJECT_PROJECTION_VERSION;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly rows: readonly SessionCatalogRow[];
  readonly coverage: SessionCatalogCoverage;
}

function sessionCatalogRowKey(row: SessionCatalogRow): string {
  return `${row.provider}\0${row.homeIdentity}\0${row.slug}\0${row.sessionId}`;
}

function preferredSessionCatalogRow(left: SessionCatalogRow, right: SessionCatalogRow): SessionCatalogRow {
  if (left.updatedAt !== right.updatedAt) return left.updatedAt > right.updatedAt ? left : right;
  const leftMetadata = `${left.projectLabel}\0${left.derivedProjectLabel ?? ''}\0${left.title}\0${left.derivedTitle ?? ''}\0${left.contactName ?? ''}`;
  const rightMetadata = `${right.projectLabel}\0${right.derivedProjectLabel ?? ''}\0${right.title}\0${right.derivedTitle ?? ''}\0${right.contactName ?? ''}`;
  return leftMetadata.localeCompare(rightMetadata) <= 0 ? left : right;
}

/** Normalize scanner and persisted-cache rows to one canonical session identity. */
export function canonicalSessionCatalogRows(rows: readonly SessionCatalogRow[]): SessionCatalogRow[] {
  const canonical = new Map<string, SessionCatalogRow>();
  for (const row of rows) {
    const key = sessionCatalogRowKey(row);
    const previous = canonical.get(key);
    canonical.set(key, previous ? preferredSessionCatalogRow(previous, row) : row);
  }
  return [...canonical.values()];
}

export function flattenSessionCatalogProjects(input: {
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly projects: readonly Project[];
}): SessionCatalogRow[] {
  return canonicalSessionCatalogRows(input.projects.flatMap((project) => project.sessions.map((session) => ({
    provider: input.provider,
    homeIdentity: input.homeIdentity,
    slug: project.slug,
    projectLabel: project.label,
    ...(project.derivedLabel ? { derivedProjectLabel: project.derivedLabel } : {}),
    sessionId: session.sessionId,
    title: session.title,
    ...(session.derivedTitle ? { derivedTitle: session.derivedTitle } : {}),
    updatedAt: session.mtime,
    ...(session.contactName ? { contactName: session.contactName } : {}),
  })))).sort((left, right) => (
    right.updatedAt - left.updatedAt
    || left.provider.localeCompare(right.provider)
    || left.homeIdentity.localeCompare(right.homeIdentity)
    || left.sessionId.localeCompare(right.sessionId)
  ));
}

export function groupSessionCatalogRows(rows: readonly SessionCatalogRow[]): Project[] {
  const groups = new Map<string, Project>();
  for (const row of canonicalSessionCatalogRows(rows)) {
    const key = `${row.provider}\0${row.homeIdentity}\0${row.slug}`;
    const project = groups.get(key) || {
      slug: row.slug,
      label: row.projectLabel,
      ...(row.derivedProjectLabel ? { derivedLabel: row.derivedProjectLabel } : {}),
      sessions: [],
    };
    project.sessions.push({
      sessionId: row.sessionId,
      title: row.title,
      ...(row.derivedTitle ? { derivedTitle: row.derivedTitle } : {}),
      mtime: row.updatedAt,
      ...(row.contactName ? { contactName: row.contactName } : {}),
    });
    groups.set(key, project);
  }
  return [...groups.values()]
    .map((project) => ({ ...project, sessions: project.sessions.sort((left, right) => right.mtime - left.mtime || left.sessionId.localeCompare(right.sessionId)) }))
    .sort((left, right) => (right.sessions[0]?.mtime || 0) - (left.sessions[0]?.mtime || 0) || left.slug.localeCompare(right.slug));
}

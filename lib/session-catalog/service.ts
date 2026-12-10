import { createHash } from 'node:crypto';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';
import type { Project, ProjectSession } from '@/lib/types';
import { STATE_DIR } from '@/lib/paths';
import { readProjectPins } from '@/lib/project-pins';
import { SessionCatalogStore } from './store';
import {
  canonicalSessionCatalogRows,
  flattenSessionCatalogProjects,
  SESSION_CATALOG_PROJECT_PAGE_SIZE,
  SESSION_CATALOG_PROJECT_PROJECTION_VERSION,
  type SessionCatalogProjectHeads,
  type SessionCatalogProjectPage,
  type SessionCatalogResolvedRows,
  type SessionCatalogResolveRef,
  type SessionCatalogRow,
  type SessionCatalogSnapshot,
} from './types';
import { readProviderCatalogProjects } from './adapters';
import { resetCatalogFileMemosForTest } from './file-memo';
import { sessionCatalogProviderHome } from './provider-home';
import { isChatLockSessionProtected } from '@/lib/chat-lock/filter';
import {
  beginSessionCatalogRefresh,
  completeSessionCatalogRefresh,
  resetSessionCatalogWatchesForTest,
  sessionCatalogNeedsRefresh as watchNeedsRefresh,
} from './watch';

const DEFAULT_PAGE_ROWS = 50;
const MAX_PAGE_ROWS = 100;
const CURSOR_LEASE_MS = 120_000;
const MAX_RESOLVED_ROWS = 200;

interface CatalogCursor {
  readonly v: 1;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly offset: number;
  readonly limit: number;
}

interface ProjectCatalogCursor {
  readonly v: 2;
  readonly scope: 'project';
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly slug: string;
  readonly offset: number;
  readonly limit: typeof SESSION_CATALOG_PROJECT_PAGE_SIZE;
}

interface IndexedProject {
  readonly slug: string;
  readonly projectLabel: string;
  readonly derivedProjectLabel?: string;
  readonly sessions: readonly SessionCatalogRow[];
  readonly projectWritable: boolean;
}

interface CatalogProjectIndex {
  readonly projects: readonly IndexedProject[];
  readonly bySlug: ReadonlyMap<string, IndexedProject>;
  readonly byIdentity: ReadonlyMap<string, SessionCatalogRow>;
  readonly bySessionId: ReadonlyMap<string, readonly SessionCatalogRow[]>;
}

export class SessionCatalogPageError extends Error {
  constructor(readonly code: 'catalog_unavailable' | 'cursor_expired' | 'invalid_request', readonly status: 400 | 409 | 503, message: string) {
    super(message);
    this.name = 'SessionCatalogPageError';
  }
}

const stores = new Map<string, SessionCatalogStore>();
const refreshes = new Map<string, Promise<SessionCatalogSnapshot>>();
const snapshots = new Map<string, SessionCatalogSnapshot>();
const projectIndexes = new Map<string, CatalogProjectIndex>();
type CatalogLeases = Map<string, { snapshot: SessionCatalogSnapshot; expiresAt: number }>;
declare global {
  var __cortexSessionCatalogLeases: CatalogLeases | undefined;
  var __cortexSessionCatalogProjectLeases: CatalogLeases | undefined;
}
// Held on globalThis so a dev-server recompile between two page requests does
// not orphan every outstanding cursor.
const flatLeases: CatalogLeases = globalThis.__cortexSessionCatalogLeases || new Map();
const projectLeases: CatalogLeases = globalThis.__cortexSessionCatalogProjectLeases || new Map();
globalThis.__cortexSessionCatalogLeases = flatLeases;
globalThis.__cortexSessionCatalogProjectLeases = projectLeases;
let protectionProbeForTest: ((provider: EngineKind, sessionId: string) => boolean) | null = null;

function sessionProtected(provider: EngineKind, sessionId: string): boolean {
  return (protectionProbeForTest ?? isChatLockSessionProtected)(provider, sessionId);
}

export function sessionCatalogHomeIdentity(provider: EngineKind): string {
  const home = sessionCatalogProviderHome(provider);
  return `sch1_${createHash('sha256').update(`${provider}\0${home}`, 'utf8').digest('base64url')}`;
}

function storeFor(stateRoot = STATE_DIR): SessionCatalogStore {
  const root = path.resolve(stateRoot);
  let store = stores.get(root);
  if (!store) {
    store = new SessionCatalogStore(root);
    stores.set(root, store);
  }
  return store;
}

export function readSessionCatalog(provider: EngineKind, stateRoot = STATE_DIR): SessionCatalogSnapshot | null {
  const key = `${path.resolve(stateRoot)}\0${provider}\0${sessionCatalogHomeIdentity(provider)}`;
  const cached = snapshots.get(key);
  const source = cached ?? storeFor(stateRoot).read(provider, sessionCatalogHomeIdentity(provider));
  if (!source) return null;
  const rows = canonicalSessionCatalogRows(source.rows)
    .filter((row) => !sessionProtected(row.provider, row.sessionId));
  const snapshot = rows.length === source.rows.length ? source : {
    ...source,
    rows,
    coverage: { ...source.coverage, scannedRows: rows.length },
  };
  if (snapshot !== source) {
    const cursorKey = leaseKey(stateRoot, provider, snapshot.generation);
    flatLeases.delete(cursorKey);
    projectLeases.delete(cursorKey);
    projectIndexes.delete(cursorKey);
  }
  snapshots.set(key, snapshot);
  return snapshot;
}

export function refreshSessionCatalog(provider: EngineKind, stateRoot = STATE_DIR): Promise<SessionCatalogSnapshot> {
  const key = `${path.resolve(stateRoot)}\0${provider}\0${sessionCatalogHomeIdentity(provider)}`;
  const existing = refreshes.get(key);
  if (existing) return existing;
  const refresh = Promise.resolve().then(() => {
    const observedWatchVersion = beginSessionCatalogRefresh(provider, stateRoot);
    const homeIdentity = sessionCatalogHomeIdentity(provider);
    const adapter = readProviderCatalogProjects(provider);
    const rows = flattenSessionCatalogProjects({ provider, homeIdentity, projects: adapter.projects })
      .filter((row) => !sessionProtected(row.provider, row.sessionId));
    const coverage = { complete: adapter.complete, scannedRows: rows.length, source: 'provider-metadata' as const };
    const previous = readSessionCatalog(provider, stateRoot);
    // An unchanged scan keeps the exact generation/body and cursor lease.
    const snapshot = previous && JSON.stringify([previous.rows, previous.coverage]) === JSON.stringify([rows, coverage])
      ? previous
      : storeFor(stateRoot).write({ provider, homeIdentity, rows, coverage });
    snapshots.set(key, snapshot);
    completeSessionCatalogRefresh(provider, stateRoot, observedWatchVersion);
    return snapshot;
  });
  refreshes.set(key, refresh);
  void refresh.then(
    () => { if (refreshes.get(key) === refresh) refreshes.delete(key); },
    () => { if (refreshes.get(key) === refresh) refreshes.delete(key); },
  );
  return refresh;
}

/** Reconcile a provider mutation after any older in-flight scan has settled. */
export async function refreshSessionCatalogAfterMutation(
  provider: EngineKind,
  stateRoot = STATE_DIR,
): Promise<SessionCatalogSnapshot> {
  const key = `${path.resolve(stateRoot)}\0${provider}\0${sessionCatalogHomeIdentity(provider)}`;
  const olderRefresh = refreshes.get(key);
  if (olderRefresh) await olderRefresh.catch(() => undefined);
  return refreshSessionCatalog(provider, stateRoot);
}

export async function bestEffortRefreshSessionCatalogAfterMutation(
  provider: EngineKind,
  options: {
    stateRoot?: string;
    refresh?: typeof refreshSessionCatalogAfterMutation;
    logger?: Pick<Console, 'warn'>;
  } = {},
): Promise<SessionCatalogSnapshot | null> {
  try {
    return await (options.refresh ?? refreshSessionCatalogAfterMutation)(provider, options.stateRoot ?? STATE_DIR);
  } catch (error) {
    (options.logger ?? console).warn('[session-catalog] post-mutation refresh failed', error);
    return null;
  }
}

export function scheduleSessionCatalogRefresh(provider: EngineKind, stateRoot = STATE_DIR): void {
  const timer = setTimeout(() => {
    if (watchNeedsRefresh(provider, stateRoot)) void refreshSessionCatalog(provider, stateRoot).catch(() => {});
  }, 0);
  timer.unref?.();
}

function cursorChecksum(value: string): string {
  return createHash('sha256').update(`session-catalog-cursor-v1\0${value}`, 'utf8').digest('base64url');
}

function projectCursorChecksum(value: string): string {
  return createHash('sha256').update(`session-catalog-project-cursor-v2\0${value}`, 'utf8').digest('base64url');
}

function encodeCursor(value: CatalogCursor): string {
  const payload = JSON.stringify(value);
  return `scp1.${Buffer.from(payload, 'utf8').toString('base64url')}.${cursorChecksum(payload)}`;
}

function decodeCursor(value: string): CatalogCursor {
  const parts = value.split('.');
  if (value.length > 2_048 || parts.length !== 3 || parts[0] !== 'scp1') {
    throw new SessionCatalogPageError('invalid_request', 400, 'The session catalog cursor is invalid.');
  }
  let payload: string;
  let parsed: unknown;
  try {
    payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    if (cursorChecksum(payload) !== parts[2]) throw new Error('checksum');
    parsed = JSON.parse(payload);
  } catch {
    throw new SessionCatalogPageError('invalid_request', 400, 'The session catalog cursor is invalid.');
  }
  const cursor = parsed as Partial<CatalogCursor> | null;
  if (!cursor || cursor.v !== 1 || !validProvider(cursor.provider) || typeof cursor.homeIdentity !== 'string'
    || typeof cursor.generation !== 'string' || !Number.isSafeInteger(cursor.offset) || (cursor.offset ?? -1) < 0
    || !Number.isSafeInteger(cursor.limit) || (cursor.limit ?? 0) < 1 || (cursor.limit ?? 0) > MAX_PAGE_ROWS) {
    throw new SessionCatalogPageError('invalid_request', 400, 'The session catalog cursor is invalid.');
  }
  return cursor as CatalogCursor;
}

function encodeProjectCursor(value: ProjectCatalogCursor): string {
  const payload = JSON.stringify(value);
  return `scpp2.${Buffer.from(payload, 'utf8').toString('base64url')}.${projectCursorChecksum(payload)}`;
}

function decodeProjectCursor(value: string): ProjectCatalogCursor {
  const parts = value.split('.');
  if (value.length > 2_048 || parts.length !== 3 || parts[0] !== 'scpp2') {
    throw new SessionCatalogPageError('invalid_request', 400, 'The project session cursor is invalid.');
  }
  let payload: string;
  let parsed: unknown;
  try {
    payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    if (projectCursorChecksum(payload) !== parts[2]) throw new Error('checksum');
    parsed = JSON.parse(payload);
  } catch {
    throw new SessionCatalogPageError('invalid_request', 400, 'The project session cursor is invalid.');
  }
  const cursor = parsed as Partial<ProjectCatalogCursor> | null;
  if (!cursor || cursor.v !== 2 || cursor.scope !== 'project' || !validProvider(cursor.provider)
    || typeof cursor.homeIdentity !== 'string' || typeof cursor.generation !== 'string'
    || !validCatalogIdentity(cursor.slug) || !Number.isSafeInteger(cursor.offset)
    || (cursor.offset ?? -1) < SESSION_CATALOG_PROJECT_PAGE_SIZE
    || (cursor.offset ?? 0) % SESSION_CATALOG_PROJECT_PAGE_SIZE !== 0
    || cursor.limit !== SESSION_CATALOG_PROJECT_PAGE_SIZE) {
    throw new SessionCatalogPageError('invalid_request', 400, 'The project session cursor is invalid.');
  }
  return cursor as ProjectCatalogCursor;
}

function validProvider(value: unknown): value is EngineKind {
  return value === 'claude' || value === 'codex' || value === 'meta' || value === 'local'
    || value === 'antigravity' || value === 'grok' || value === 'kimi';
}

function leaseKey(stateRoot: string, provider: EngineKind, generation: string): string {
  return `${path.resolve(stateRoot)}\0${provider}\0${generation}`;
}

function pruneExpiredCatalogLeases(now: number): void {
  for (const [key, lease] of flatLeases) {
    if (lease.expiresAt >= now) continue;
    flatLeases.delete(key);
  }
  for (const [key, lease] of projectLeases) {
    if (lease.expiresAt >= now) continue;
    projectLeases.delete(key);
    projectIndexes.delete(key);
  }
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function validCatalogIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && !CONTROL_CHARACTERS.test(value);
}

function catalogRowIdentity(row: SessionCatalogRow): string {
  return `${row.slug}\0${row.sessionId}`;
}

function projectIndexFor(snapshot: SessionCatalogSnapshot, stateRoot: string): CatalogProjectIndex {
  const key = leaseKey(stateRoot, snapshot.provider, snapshot.generation);
  const cached = projectIndexes.get(key);
  if (cached) return cached;

  const scope = `${path.resolve(stateRoot)}\0${snapshot.provider}\0`;
  for (const candidate of projectIndexes.keys()) {
    if (candidate.startsWith(scope) && candidate !== key && !projectLeases.has(candidate)) projectIndexes.delete(candidate);
  }

  const grouped = new Map<string, SessionCatalogRow[]>();
  for (const row of snapshot.rows) {
    const rows = grouped.get(row.slug);
    if (rows) rows.push(row);
    else grouped.set(row.slug, [row]);
  }
  const projects: IndexedProject[] = [...grouped.entries()].map(([slug, projectRows]) => {
    projectRows.sort((left, right) => right.updatedAt - left.updatedAt || left.sessionId.localeCompare(right.sessionId));
    const newest = projectRows[0]!;
    return {
      slug,
      projectLabel: newest.projectLabel,
      ...(newest.derivedProjectLabel ? { derivedProjectLabel: newest.derivedProjectLabel } : {}),
      sessions: projectRows,
      projectWritable: snapshot.provider !== 'antigravity'
        || projectRows.every((row) => !row.sessionId.startsWith('import:')),
    };
  }).sort((left, right) => (
    (right.sessions[0]?.updatedAt ?? 0) - (left.sessions[0]?.updatedAt ?? 0)
    || left.slug.localeCompare(right.slug)
  ));
  const byIdentity = new Map<string, SessionCatalogRow>();
  const bySessionId = new Map<string, SessionCatalogRow[]>();
  for (const project of projects) {
    for (const row of project.sessions) {
      byIdentity.set(catalogRowIdentity(row), row);
      const matching = bySessionId.get(row.sessionId);
      if (matching) matching.push(row);
      else bySessionId.set(row.sessionId, [row]);
    }
  }
  const index = {
    projects,
    bySlug: new Map(projects.map((project) => [project.slug, project])),
    byIdentity,
    bySessionId,
  } satisfies CatalogProjectIndex;
  projectIndexes.set(key, index);
  return index;
}

function currentSnapshot(provider: EngineKind, stateRoot: string): SessionCatalogSnapshot {
  const snapshot = readSessionCatalog(provider, stateRoot);
  if (!snapshot) throw new SessionCatalogPageError('catalog_unavailable', 503, 'The session catalog is not ready.');
  return snapshot;
}

/** Merge an engine view with the fresh metadata catalog so project actions never use a five-row UI page as authority. */
export function mergeSessionCatalogProjectInventory(
  slug: string,
  engineProject: Project | null | undefined,
  catalogRows: readonly SessionCatalogRow[],
): Project | null {
  if (!engineProject && !catalogRows.length) return null;
  const sessions = new Map<string, ProjectSession>();
  for (const row of catalogRows) {
    sessions.set(row.sessionId, {
      sessionId: row.sessionId,
      title: row.title,
      ...(row.derivedTitle ? { derivedTitle: row.derivedTitle } : {}),
      mtime: row.updatedAt,
      ...(row.contactName ? { contactName: row.contactName } : {}),
    });
  }
  for (const session of engineProject?.sessions ?? []) sessions.set(session.sessionId, session);
  const newest = catalogRows[0];
  return {
    slug,
    label: engineProject?.label ?? newest?.projectLabel ?? slug,
    ...(engineProject?.derivedLabel || newest?.derivedProjectLabel
      ? { derivedLabel: engineProject?.derivedLabel ?? newest?.derivedProjectLabel }
      : {}),
    sessions: [...sessions.values()].sort((left, right) => right.mtime - left.mtime || left.sessionId.localeCompare(right.sessionId)),
  };
}

function projectNextCursor(snapshot: SessionCatalogSnapshot, slug: string, nextOffset: number, total: number): string | null {
  return nextOffset < total
    ? encodeProjectCursor({
        v: 2,
        scope: 'project',
        provider: snapshot.provider,
        homeIdentity: snapshot.homeIdentity,
        generation: snapshot.generation,
        slug,
        offset: nextOffset,
        limit: SESSION_CATALOG_PROJECT_PAGE_SIZE,
      })
    : null;
}

export function readSessionCatalogProjectHeads(input: {
  readonly provider: EngineKind;
  readonly stateRoot?: string;
  readonly now?: number;
}): SessionCatalogProjectHeads {
  const stateRoot = input.stateRoot ?? STATE_DIR;
  const now = input.now ?? Date.now();
  pruneExpiredCatalogLeases(now);
  const snapshot = currentSnapshot(input.provider, stateRoot);
  projectLeases.set(leaseKey(stateRoot, input.provider, snapshot.generation), { snapshot, expiresAt: now + CURSOR_LEASE_MS });
  const index = projectIndexFor(snapshot, stateRoot);
  const pinBySlug = new Map(readProjectPins(input.provider, path.join(stateRoot, 'project-pins.json'))
    .map((pin) => [pin.slug, pin.pinnedAt]));
  const ordered = [...index.projects].sort((left, right) => {
    const leftPin = pinBySlug.get(left.slug);
    const rightPin = pinBySlug.get(right.slug);
    if (leftPin !== undefined || rightPin !== undefined) {
      if (leftPin === undefined) return 1;
      if (rightPin === undefined) return -1;
      return rightPin - leftPin || left.slug.localeCompare(right.slug);
    }
    return (right.sessions[0]?.updatedAt ?? 0) - (left.sessions[0]?.updatedAt ?? 0)
      || left.slug.localeCompare(right.slug);
  });
  let pinRank = 0;
  return {
    projectionVersion: SESSION_CATALOG_PROJECT_PROJECTION_VERSION,
    provider: input.provider,
    homeIdentity: snapshot.homeIdentity,
    generation: snapshot.generation,
    projects: ordered.map((project) => {
      const pinned = pinBySlug.has(project.slug);
      return {
        slug: project.slug,
        projectLabel: project.projectLabel,
        ...(project.derivedProjectLabel ? { derivedProjectLabel: project.derivedProjectLabel } : {}),
        sessions: project.sessions.slice(0, SESSION_CATALOG_PROJECT_PAGE_SIZE),
        indexedSessionCount: project.sessions.length,
        nextCursor: projectNextCursor(
          snapshot,
          project.slug,
          Math.min(SESSION_CATALOG_PROJECT_PAGE_SIZE, project.sessions.length),
          project.sessions.length,
        ),
        pinned,
        pinRank: pinned ? pinRank++ : null,
        projectWritable: project.projectWritable,
      };
    }),
    coverage: snapshot.coverage,
  };
}

export function readSessionCatalogProjectPage(input: {
  readonly provider: EngineKind;
  readonly slug: string;
  readonly cursor: string;
  readonly stateRoot?: string;
  readonly now?: number;
}): SessionCatalogProjectPage {
  const stateRoot = input.stateRoot ?? STATE_DIR;
  const now = input.now ?? Date.now();
  if (!validCatalogIdentity(input.slug)) {
    throw new SessionCatalogPageError('invalid_request', 400, 'A valid project slug is required.');
  }
  const cursor = decodeProjectCursor(input.cursor);
  if (cursor.provider !== input.provider || cursor.homeIdentity !== sessionCatalogHomeIdentity(input.provider)
    || cursor.slug !== input.slug) {
    throw new SessionCatalogPageError('invalid_request', 400, 'The project session cursor does not match this project.');
  }
  const current = currentSnapshot(input.provider, stateRoot);
  if (current.generation !== cursor.generation || current.homeIdentity !== cursor.homeIdentity) {
    throw new SessionCatalogPageError('cursor_expired', 409, 'The project session cursor expired.');
  }
  const key = leaseKey(stateRoot, input.provider, cursor.generation);
  const lease = projectLeases.get(key);
  if (!lease || lease.expiresAt < now) {
    projectLeases.delete(key);
    projectIndexes.delete(key);
    throw new SessionCatalogPageError('cursor_expired', 409, 'The project session cursor expired.');
  }
  const snapshot = lease.snapshot;
  const project = projectIndexFor(snapshot, stateRoot).bySlug.get(input.slug);
  if (!project) {
    throw new SessionCatalogPageError('invalid_request', 400, 'The project session cursor does not match this project.');
  }
  const sessions = project.sessions.slice(cursor.offset, cursor.offset + SESSION_CATALOG_PROJECT_PAGE_SIZE);
  if (sessions.some((row) => sessionProtected(row.provider, row.sessionId))) {
    projectLeases.delete(key);
    projectIndexes.delete(key);
    throw new SessionCatalogPageError('cursor_expired', 409, 'The project session cursor expired.');
  }
  const nextOffset = cursor.offset + sessions.length;
  return {
    projectionVersion: SESSION_CATALOG_PROJECT_PROJECTION_VERSION,
    provider: input.provider,
    homeIdentity: snapshot.homeIdentity,
    generation: snapshot.generation,
    slug: input.slug,
    sessions,
    indexedSessionCount: project.sessions.length,
    nextCursor: projectNextCursor(snapshot, input.slug, nextOffset, project.sessions.length),
    coverage: snapshot.coverage,
  };
}

export function resolveSessionCatalogRows(input: {
  readonly provider: EngineKind;
  readonly refs: readonly SessionCatalogResolveRef[];
  readonly stateRoot?: string;
}): SessionCatalogResolvedRows {
  if (!Array.isArray(input.refs) || input.refs.length > 200) {
    throw new SessionCatalogPageError('invalid_request', 400, 'At most 200 session references are allowed.');
  }
  for (const ref of input.refs) {
    if (!ref || !validCatalogIdentity(ref.sessionId)
      || (ref.slug !== undefined && !validCatalogIdentity(ref.slug))) {
      throw new SessionCatalogPageError('invalid_request', 400, 'Each session reference must contain a valid session id and optional project slug.');
    }
  }
  const stateRoot = input.stateRoot ?? STATE_DIR;
  const snapshot = currentSnapshot(input.provider, stateRoot);
  pruneExpiredCatalogLeases(Date.now());
  const index = projectIndexFor(snapshot, stateRoot);
  const rows: SessionCatalogRow[] = [];
  const observed = new Set<string>();
  for (const ref of input.refs) {
    const matches = ref.slug === undefined
      ? index.bySessionId.get(ref.sessionId) ?? []
      : [index.byIdentity.get(`${ref.slug}\0${ref.sessionId}`)].filter((row): row is SessionCatalogRow => !!row);
    for (const row of matches) {
      const identity = catalogRowIdentity(row);
      if (observed.has(identity)) continue;
      if (rows.length >= MAX_RESOLVED_ROWS) {
        throw new SessionCatalogPageError('invalid_request', 400, 'The resolved session row limit was exceeded.');
      }
      observed.add(identity);
      rows.push(row);
    }
  }
  return {
    projectionVersion: SESSION_CATALOG_PROJECT_PROJECTION_VERSION,
    provider: input.provider,
    homeIdentity: snapshot.homeIdentity,
    generation: snapshot.generation,
    rows,
    coverage: snapshot.coverage,
  };
}

export function readSessionCatalogPage(input: {
  readonly provider: EngineKind;
  readonly stateRoot?: string;
  readonly cursor?: string | null;
  readonly limit?: number;
  readonly now?: number;
}) {
  const stateRoot = input.stateRoot ?? STATE_DIR;
  const now = input.now ?? Date.now();
  let snapshot: SessionCatalogSnapshot;
  let offset = 0;
  let limit = input.limit ?? DEFAULT_PAGE_ROWS;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_ROWS) {
    throw new SessionCatalogPageError('invalid_request', 400, 'The session catalog page size is invalid.');
  }
  if (input.cursor) {
    const cursor = decodeCursor(input.cursor);
    if (cursor.provider !== input.provider || cursor.homeIdentity !== sessionCatalogHomeIdentity(input.provider)) {
      throw new SessionCatalogPageError('invalid_request', 400, 'The session catalog cursor does not match this provider.');
    }
    // Re-read the current snapshot so a newly-created Chat Lock revokes same-generation leases.
    currentSnapshot(input.provider, stateRoot);
    const leaseKeyValue = leaseKey(stateRoot, input.provider, cursor.generation);
    const lease = flatLeases.get(leaseKeyValue);
    if (!lease || lease.expiresAt < now) {
      throw new SessionCatalogPageError('cursor_expired', 409, 'The session catalog cursor expired.');
    }
    snapshot = lease.snapshot;
    offset = cursor.offset;
    limit = cursor.limit;
    const candidateRows = snapshot.rows.slice(offset, offset + limit);
    if (candidateRows.some((row) => sessionProtected(row.provider, row.sessionId))) {
      flatLeases.delete(leaseKeyValue);
      throw new SessionCatalogPageError('cursor_expired', 409, 'The session catalog cursor expired.');
    }
  } else {
    const current = readSessionCatalog(input.provider, stateRoot);
    if (!current) throw new SessionCatalogPageError('catalog_unavailable', 503, 'The session catalog is not ready.');
    snapshot = current;
    flatLeases.set(leaseKey(stateRoot, input.provider, snapshot.generation), { snapshot, expiresAt: now + CURSOR_LEASE_MS });
  }
  const rows = snapshot.rows.slice(offset, offset + limit);
  const nextOffset = offset + rows.length;
  const nextCursor = nextOffset < snapshot.rows.length
    ? encodeCursor({
        v: 1,
        provider: input.provider,
        homeIdentity: snapshot.homeIdentity,
        generation: snapshot.generation,
        offset: nextOffset,
        limit,
      })
    : null;
  return {
    schemaVersion: 1 as const,
    provider: input.provider,
    homeIdentity: snapshot.homeIdentity,
    generation: snapshot.generation,
    rows,
    nextCursor,
    coverage: snapshot.coverage,
    totalRows: snapshot.rows.length,
  };
}

export function resetSessionCatalogServiceForTest(): void {
  stores.clear();
  refreshes.clear();
  snapshots.clear();
  projectIndexes.clear();
  flatLeases.clear();
  projectLeases.clear();
  protectionProbeForTest = null;
  resetSessionCatalogWatchesForTest();
  resetCatalogFileMemosForTest();
}

/** Test-only Chat Lock seam; resetSessionCatalogServiceForTest restores production filtering. */
export function setSessionCatalogProtectionProbeForTest(
  probe: ((provider: EngineKind, sessionId: string) => boolean) | null,
): void {
  protectionProbeForTest = probe;
}

export function sessionCatalogNeedsRefresh(provider: EngineKind, stateRoot = STATE_DIR, now = Date.now()): boolean {
  return watchNeedsRefresh(provider, stateRoot, now);
}

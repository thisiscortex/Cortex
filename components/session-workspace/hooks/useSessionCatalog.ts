'use client';

import { movePinnedSlug } from '@/lib/project-pin-order';
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslations } from 'next-intl';
import type { Project, ProjectSession } from '@/lib/types';
import type { EngineKind } from '@/lib/engines/types';
import type { SessionCatalogRow } from '@/lib/session-catalog/types';
import { apiFetch } from '@/lib/api-client';
import { readDiagnosticJson } from '@/lib/self-debug/client';

const VISIBLE_REFRESH_MS = 9_500;
const HIDDEN_REFRESH_MS = 60_000;
const REQUEST_TIMEOUT_MS = 12_000;
const INITIAL_PAGE_TIMEOUT_MS = process.env.NODE_ENV === 'development' ? 60_000 : REQUEST_TIMEOUT_MS;
const PROJECT_PAGE_SIZE = 5;

export type ProjectPageStatus = 'idle' | 'loading' | 'error';

export interface ProjectPagingState {
  readonly indexedSessionCount: number;
  readonly nextCursor: string | null;
  readonly pinned: boolean;
  readonly pinRank: number | null;
  readonly pinning: boolean;
  readonly projectWritable: boolean;
  readonly desiredDepth: number;
  readonly status: ProjectPageStatus;
  readonly error: string | null;
}

interface InternalProjectPagingState extends ProjectPagingState {
  readonly headSessions: readonly ProjectSession[];
  readonly durableSessions: readonly ProjectSession[];
  readonly requiredSessions: ReadonlyMap<string, ProjectSession>;
  readonly authoritativePinned: boolean;
  readonly authoritativePinRank: number | null;
}

interface ProviderCatalogState {
  readonly projects: Project[];
  readonly pages: ReadonlyMap<string, InternalProjectPagingState>;
  readonly generation: string;
  readonly homeIdentity: string;
}

export interface RequiredSessionRef {
  readonly slug?: string;
  readonly sessionId: string;
}

interface ProjectHead {
  readonly slug: string;
  readonly projectLabel: string;
  readonly derivedProjectLabel?: string;
  readonly sessions: readonly SessionCatalogRow[];
  readonly indexedSessionCount: number;
  readonly nextCursor: string | null;
  readonly pinned: boolean;
  readonly pinRank: number | null;
  readonly projectWritable: boolean;
  readonly messengerAccountLabel?: string;
}

interface ProjectHeadsResponse {
  readonly projectionVersion: 1;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly projects: readonly ProjectHead[];
}

interface ProjectPageResponse {
  readonly projectionVersion: 1;
  readonly provider: EngineKind;
  readonly homeIdentity: string;
  readonly generation: string;
  readonly slug: string;
  readonly sessions: readonly SessionCatalogRow[];
  readonly indexedSessionCount: number;
  readonly nextCursor: string | null;
}

class CatalogRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const providerCatalogCache = new Map<EngineKind, ProviderCatalogState>();
const providerValidators = new Map<EngineKind, string>();
const EMPTY_PAGES: ReadonlyMap<string, ProjectPagingState> = new Map();
const requiredIdentity = (slug: string, sessionId: string) => `${slug}\0${sessionId}`;

interface PageFlight {
  readonly token: symbol;
  readonly provider: EngineKind;
  readonly epoch: number;
  readonly controller: AbortController;
  readonly promise: Promise<void>;
}

function visibleSessions(durable: readonly ProjectSession[], required: ReadonlyMap<string, ProjectSession>): ProjectSession[] {
  return orderedSessions([...durable, ...required.values()]);
}

function validRow(value: unknown, provider: EngineKind, slug?: string): value is SessionCatalogRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Partial<SessionCatalogRow>;
  return row.provider === provider && typeof row.homeIdentity === 'string' && typeof row.slug === 'string'
    && (!slug || row.slug === slug) && typeof row.sessionId === 'string' && typeof row.projectLabel === 'string'
    && typeof row.title === 'string' && Number.isFinite(row.updatedAt);
}

function validCursor(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function validHeads(value: unknown, provider: EngineKind): value is ProjectHeadsResponse {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const page = value as Partial<ProjectHeadsResponse>;
  return page.projectionVersion === 1 && page.provider === provider && typeof page.homeIdentity === 'string'
    && typeof page.generation === 'string' && Array.isArray(page.projects) && page.projects.every((candidate) => {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
      const project = candidate as Partial<ProjectHead>;
      return typeof project.slug === 'string' && typeof project.projectLabel === 'string'
        && Array.isArray(project.sessions) && project.sessions.every((row) => validRow(row, provider, project.slug))
        && Number.isInteger(project.indexedSessionCount) && Number(project.indexedSessionCount) >= 0
        && validCursor(project.nextCursor) && typeof project.pinned === 'boolean'
        && typeof project.projectWritable === 'boolean'
        && (project.messengerAccountLabel === undefined || typeof project.messengerAccountLabel === 'string')
        && (project.pinRank === null || Number.isInteger(project.pinRank));
    });
}

function validProjectPage(value: unknown, provider: EngineKind, slug: string): value is ProjectPageResponse {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const page = value as Partial<ProjectPageResponse>;
  return page.projectionVersion === 1 && page.provider === provider && page.slug === slug
    && typeof page.homeIdentity === 'string' && typeof page.generation === 'string'
    && Array.isArray(page.sessions) && page.sessions.every((row) => validRow(row, provider, slug))
    && Number.isInteger(page.indexedSessionCount) && Number(page.indexedSessionCount) >= 0
    && validCursor(page.nextCursor);
}

function sessionFromRow(row: SessionCatalogRow): ProjectSession {
  return {
    sessionId: row.sessionId,
    title: row.title,
    ...(row.derivedTitle ? { derivedTitle: row.derivedTitle } : {}),
    mtime: row.updatedAt,
    ...(row.contactName ? { contactName: row.contactName } : {}),
  };
}

function orderedSessions(sessions: readonly ProjectSession[]): ProjectSession[] {
  const byId = new Map<string, ProjectSession>();
  for (const session of sessions) byId.set(session.sessionId, session);
  return [...byId.values()].sort((left, right) => right.mtime - left.mtime || left.sessionId.localeCompare(right.sessionId));
}

function sameSession(left: ProjectSession, right: ProjectSession): boolean {
  return left.sessionId === right.sessionId && left.title === right.title && left.mtime === right.mtime
    && left.derivedTitle === right.derivedTitle && left.contactName === right.contactName;
}

function reuseProjects(previous: readonly Project[] | null, next: readonly Project[]): Project[] {
  if (!previous) return [...next];
  const bySlug = new Map(previous.map((project) => [project.slug, project]));
  const merged = next.map((project) => {
    const prior = bySlug.get(project.slug);
    if (!prior) return project;
    const byId = new Map(prior.sessions.map((session) => [session.sessionId, session]));
    const sessions = project.sessions.map((session) => {
      const old = byId.get(session.sessionId);
      return old && sameSession(old, session) ? old : session;
    });
    return prior.label === project.label && prior.derivedLabel === project.derivedLabel
      && sessions.length === prior.sessions.length && sessions.every((session, index) => session === prior.sessions[index])
      ? prior : { ...project, sessions };
  });
  return merged.length === previous.length && merged.every((project, index) => project === previous[index])
    ? previous as Project[] : merged;
}

function orderCatalogProjects(projects: readonly Project[], pages: ReadonlyMap<string, InternalProjectPagingState>): Project[] {
  return [...projects].sort((left, right) => {
    const leftPage = pages.get(left.slug);
    const rightPage = pages.get(right.slug);
    if (leftPage?.pinned || rightPage?.pinned) {
      if (!leftPage?.pinned) return 1;
      if (!rightPage?.pinned) return -1;
      return (leftPage.pinRank ?? Number.MAX_SAFE_INTEGER) - (rightPage.pinRank ?? Number.MAX_SAFE_INTEGER)
        || left.slug.localeCompare(right.slug);
    }
    return (rightPage?.durableSessions[0]?.mtime ?? 0) - (leftPage?.durableSessions[0]?.mtime ?? 0)
      || left.slug.localeCompare(right.slug);
  });
}

function normalizeTransientState(state: ProviderCatalogState): ProviderCatalogState {
  let changed = false;
  const pages = new Map<string, InternalProjectPagingState>();
  for (const [slug, page] of state.pages) {
    if (page.status !== 'loading' && !page.pinning) { pages.set(slug, page); continue; }
    changed = true;
    pages.set(slug, {
      ...page,
      desiredDepth: page.status === 'loading' ? Math.max(PROJECT_PAGE_SIZE, page.durableSessions.length) : page.desiredDepth,
      status: page.status === 'loading' ? 'idle' : page.status,
      error: page.status === 'loading' ? null : page.error,
      pinned: page.pinning ? page.authoritativePinned : page.pinned,
      pinRank: page.pinning ? page.authoritativePinRank : page.pinRank,
      pinning: false,
    });
  }
  return changed ? { ...state, pages, projects: orderCatalogProjects(state.projects, pages) } : state;
}

function restoreAuthoritativePins(state: ProviderCatalogState): ProviderCatalogState {
  const pages = new Map<string, InternalProjectPagingState>();
  for (const [slug, page] of state.pages) pages.set(slug, {
    ...page,
    pinned: page.authoritativePinned,
    pinRank: page.authoritativePinRank,
    pinning: false,
  });
  return { ...state, pages, projects: orderCatalogProjects(state.projects, pages) };
}

function reconcileAuthoritativePins(state: ProviderCatalogState, value: ProjectHeadsResponse): ProviderCatalogState {
  const heads = new Map(value.projects.map((project) => [project.slug, project]));
  const pages = new Map<string, InternalProjectPagingState>();
  for (const [slug, page] of state.pages) {
    const head = heads.get(slug);
    pages.set(slug, head ? {
      ...page,
      pinned: head.pinned,
      pinRank: head.pinRank,
      pinning: false,
      authoritativePinned: head.pinned,
      authoritativePinRank: head.pinRank,
      projectWritable: head.projectWritable,
    } : { ...page, pinning: false });
  }
  return { ...state, pages, projects: orderCatalogProjects(state.projects, pages) };
}

function mergeHeads(previous: ProviderCatalogState | null, value: ProjectHeadsResponse): ProviderCatalogState {
  const previousBySlug = new Map(previous?.projects.map((project) => [project.slug, project]) ?? []);
  const sameGeneration = previous?.generation === value.generation && previous.homeIdentity === value.homeIdentity;
  const pages = new Map<string, InternalProjectPagingState>();
  const projects = value.projects.map((head): Project => {
    const priorProject = previousBySlug.get(head.slug);
    const priorPage = previous?.pages.get(head.slug);
    const headSessions = orderedSessions(head.sessions.map(sessionFromRow));
    const desiredDepth = priorPage?.desiredDepth ?? PROJECT_PAGE_SIZE;
    const headIds = new Set(headSessions.map((session) => session.sessionId));
    const retainedTail = sameGeneration && desiredDepth > PROJECT_PAGE_SIZE
      ? (priorPage?.durableSessions ?? priorProject?.sessions ?? []).filter((session) => !headIds.has(session.sessionId))
      : [];
    const durableSessions = orderedSessions([...headSessions, ...retainedTail]).slice(0, desiredDepth);
    const durableIds = new Set(durableSessions.map((session) => session.sessionId));
    const requiredSessions = new Map([...(priorPage?.requiredSessions ?? [])]
      .filter(([, session]) => !durableIds.has(session.sessionId)));
    const sessions = visibleSessions(durableSessions, requiredSessions);
    const preservePendingPin = priorPage?.pinning === true;
    pages.set(head.slug, {
      indexedSessionCount: head.indexedSessionCount,
      nextCursor: sameGeneration && desiredDepth > PROJECT_PAGE_SIZE && priorPage ? priorPage.nextCursor : head.nextCursor,
      pinned: preservePendingPin ? priorPage.pinned : head.pinned,
      pinRank: preservePendingPin ? priorPage.pinRank : head.pinRank,
      pinning: preservePendingPin,
      desiredDepth,
      status: priorPage?.status === 'loading' ? 'loading' : 'idle',
      error: null,
      headSessions,
      durableSessions,
      requiredSessions,
      authoritativePinned: head.pinned,
      authoritativePinRank: head.pinRank,
      projectWritable: head.projectWritable,
    });
    return {
      slug: head.slug,
      label: head.projectLabel,
      ...(head.derivedProjectLabel ? { derivedLabel: head.derivedProjectLabel } : {}),
      ...(head.messengerAccountLabel ? { messengerAccountLabel: head.messengerAccountLabel } : {}),
      sessions,
    };
  });
  return {
    projects: orderCatalogProjects(reuseProjects(previous?.projects ?? null, projects), pages),
    pages,
    generation: value.generation,
    homeIdentity: value.homeIdentity,
  };
}

function withoutRequiredSessions(state: ProviderCatalogState): ProviderCatalogState {
  let changed = false;
  const pages = new Map<string, InternalProjectPagingState>();
  const projects = state.projects.map((project) => {
    const page = state.pages.get(project.slug);
    if (!page || page.requiredSessions.size === 0) return project;
    changed = true;
    pages.set(project.slug, { ...page, requiredSessions: new Map() });
    return { ...project, sessions: [...page.durableSessions] };
  });
  if (!changed) return state;
  for (const [slug, page] of state.pages) if (!pages.has(slug)) pages.set(slug, page);
  return { ...state, projects, pages };
}

function responseError(value: unknown, fallback: string): string {
  return value && typeof value === 'object' && !Array.isArray(value) && typeof (value as { error?: unknown }).error === 'string'
    ? (value as { error: string }).error : fallback;
}

export function useSessionCatalog(provider: EngineKind, refreshNonce: number): {
  readonly projects: Project[] | null;
  readonly projectPages: ReadonlyMap<string, ProjectPagingState>;
  readonly setProjects: Dispatch<SetStateAction<Project[] | null>>;
  readonly error: string | null;
  readonly retry: () => void;
  readonly loadMore: (slug: string) => void;
  readonly retryProject: (slug: string) => void;
  readonly toggleProjectPin: (slug: string, pinned: boolean) => void;
  readonly moveProjectPin: (slug: string, before: string | null) => void;
  readonly removeSession: (slug: string, sessionId: string) => void;
  readonly removeProject: (slug: string) => void;
  readonly renameProject: (slug: string, label: string, derivedLabel: string) => void;
  readonly renameSession: (slug: string, sessionId: string, title: string, derivedTitle: string) => void;
  readonly setRequiredSessionRefs: (refs: readonly RequiredSessionRef[]) => void;
  readonly catalogGeneration: string | null;
} {
  const t = useTranslations('sessionWorkspace');
  const [catalog, setCatalog] = useState<ProviderCatalogState | null>(() => providerCatalogCache.get(provider) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const catalogRef = useRef(catalog); catalogRef.current = catalog;
  const providerRef = useRef(provider);
  const providerEpochRef = useRef(0);
  if (providerRef.current !== provider) {
    providerRef.current = provider;
    providerEpochRef.current += 1;
  }
  const requestRef = useRef(0);
  const pageControllersRef = useRef(new Map<string, AbortController>());
  const pageFlightsRef = useRef(new Map<string, PageFlight>());
  const rebaseRef = useRef<(slug: string, depth: number) => void>(() => undefined);
  const pinTokensRef = useRef(new Map<string, symbol>());
  const pinControllerRef = useRef<AbortController | null>(null);
  const requiredRefsRef = useRef<readonly RequiredSessionRef[]>([]);
  const requiredControllerRef = useRef<AbortController | null>(null);
  const requiredRequestRef = useRef(0);
  const refreshRequiredRef = useRef<() => void>(() => undefined);
  // A deleted row may be visible only through a pin/placement overlay and not
  // exist in the currently loaded durable page. Track the successful mutation
  // receipt until the next authoritative generation so its indexed count is
  // decremented exactly once without becoming a permanent tombstone.
  const removedSessionCountsRef = useRef(new Set<string>());
  const effectProviderRef = useRef(provider);

  const commit = useCallback((update: (previous: ProviderCatalogState | null) => ProviderCatalogState | null) => {
    const next = update(catalogRef.current);
    if (next === catalogRef.current) return;
    catalogRef.current = next;
    if (next) providerCatalogCache.set(provider, next);
    else providerCatalogCache.delete(provider);
    setCatalog(next);
  }, [provider]);

  useEffect(() => {
    const previousProvider = effectProviderRef.current;
    if (previousProvider !== provider) {
      const previous = providerCatalogCache.get(previousProvider);
      if (previous) providerCatalogCache.set(previousProvider, normalizeTransientState(previous));
      effectProviderRef.current = provider;
    }
    for (const controller of pageControllersRef.current.values()) controller.abort();
    pageControllersRef.current.clear();
    pageFlightsRef.current.clear();
    pinControllerRef.current?.abort(); pinControllerRef.current = null; pinTokensRef.current.clear();
    requiredControllerRef.current?.abort(); requiredControllerRef.current = null;
    requiredRequestRef.current += 1; requiredRefsRef.current = [];
    removedSessionCountsRef.current.clear();
    const rawCached = providerCatalogCache.get(provider) ?? null;
    const cached = rawCached ? withoutRequiredSessions(normalizeTransientState(rawCached)) : null;
    if (cached) providerCatalogCache.set(provider, cached);
    catalogRef.current = cached;
    setCatalog(cached);
    setError(null);
  }, [provider]);

  const requestHeads = useCallback(async (mode: 'conditional' | 'unconditional' | 'refresh', signal: AbortSignal): Promise<ProjectHeadsResponse | null> => {
    const params = new URLSearchParams({ provider, view: 'projects' });
    if (mode === 'refresh') params.set('refresh', '1');
    const validator = mode === 'conditional' && providerCatalogCache.has(provider) ? providerValidators.get(provider) : null;
    const response = await apiFetch(`/api/session-catalog?${params}`, {
      cache: 'no-store', signal, ...(validator ? { headers: { 'If-None-Match': validator } } : {}),
    });
    if (response.status === 304 && validator) return null;
    const value = await readDiagnosticJson(response).catch(() => null);
    if (!response.ok || !validHeads(value, provider)) {
      throw new CatalogRequestError(responseError(value, t('catalogHttpError', { status: response.status })), response.status);
    }
    const etag = response.headers.get('etag');
    if (etag) providerValidators.set(provider, etag); else providerValidators.delete(provider);
    return value;
  }, [provider, t]);

  const requestProjectPage = useCallback(async (slug: string, cursor: string, signal: AbortSignal): Promise<ProjectPageResponse> => {
    const params = new URLSearchParams({ provider, view: 'project', slug, cursor });
    const requestController = new AbortController();
    let timeout: number | null = null;
    const abort = () => {
      if (timeout !== null) { window.clearTimeout(timeout); timeout = null; }
      requestController.abort();
    };
    signal.addEventListener('abort', abort, { once: true });
    timeout = window.setTimeout(abort, REQUEST_TIMEOUT_MS);
    try {
      const response = await apiFetch(`/api/session-catalog?${params}`, { cache: 'no-store', signal: requestController.signal });
      const value = await readDiagnosticJson(response).catch(() => null);
      if (!response.ok || !validProjectPage(value, provider, slug)) {
        throw new CatalogRequestError(responseError(value, t('loadMoreSessionsError')), response.status);
      }
      return value;
    } catch (reason) {
      if (requestController.signal.aborted && !signal.aborted) {
        throw new CatalogRequestError(t('loadMoreSessionsTimeout', { seconds: REQUEST_TIMEOUT_MS / 1000 }), 408);
      }
      throw reason;
    } finally {
      if (timeout !== null) window.clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
  }, [provider, t]);

  const updateProject = useCallback((slug: string, update: (project: Project, page: InternalProjectPagingState) => {
    project?: Project; page?: InternalProjectPagingState;
  }) => {
    commit((current) => {
      if (!current) return current;
      const index = current.projects.findIndex((project) => project.slug === slug);
      const page = current.pages.get(slug);
      if (index < 0 || !page) return current;
      const result = update(current.projects[index], page);
      const project = result.project ?? current.projects[index];
      const nextPage = result.page ?? page;
      if (project === current.projects[index] && nextPage === page) return current;
      const projects = [...current.projects]; projects[index] = project;
      const pages = new Map(current.pages); pages.set(slug, nextPage);
      return { ...current, projects, pages };
    });
  }, [commit]);

  const isCurrentFlight = useCallback((slug: string, token: symbol, flightProvider: EngineKind, epoch: number) => {
    const active = pageFlightsRef.current.get(slug);
    return active?.token === token && providerRef.current === flightProvider && providerEpochRef.current === epoch;
  }, []);

  const performRebase = useCallback(async (
    slug: string,
    desiredDepth: number,
    renewHead: boolean,
    context: { token: symbol; provider: EngineKind; epoch: number; controller: AbortController },
  ) => {
    let headValue: ProjectHeadsResponse | null = null;
    let generation: string;
    let homeIdentity: string;
    let sessions: ProjectSession[];
    let headSessions: ProjectSession[];
    let indexedSessionCount: number;
    let cursor: string | null;
    if (renewHead) {
      const headTimeout = window.setTimeout(() => context.controller.abort(), INITIAL_PAGE_TIMEOUT_MS);
      try { headValue = await requestHeads('unconditional', context.controller.signal); }
      finally { window.clearTimeout(headTimeout); }
      if (!headValue || !isCurrentFlight(slug, context.token, context.provider, context.epoch)) throw new DOMException('Stale catalog flight', 'AbortError');
      const head = headValue.projects.find((project) => project.slug === slug);
      if (!head) {
        commit((current) => {
          if (!current) return current;
          const pages = new Map(current.pages); pages.delete(slug);
          return { ...current, pages, projects: current.projects.filter((project) => project.slug !== slug) };
        });
        return;
      }
      generation = headValue.generation;
      homeIdentity = headValue.homeIdentity;
      headSessions = orderedSessions(head.sessions.map(sessionFromRow));
      sessions = [...headSessions];
      indexedSessionCount = head.indexedSessionCount;
      cursor = head.nextCursor;
    } else {
      const base = catalogRef.current;
      const pageState = base?.pages.get(slug);
      if (!base || !pageState) return;
      generation = base.generation;
      homeIdentity = base.homeIdentity;
      headSessions = [...pageState.headSessions];
      sessions = [...headSessions];
      indexedSessionCount = pageState.indexedSessionCount;
      cursor = pageState.nextCursor;
    }
    while (sessions.length < desiredDepth && cursor) {
      const value = await requestProjectPage(slug, cursor, context.controller.signal);
      if (!isCurrentFlight(slug, context.token, context.provider, context.epoch)) throw new DOMException('Stale catalog flight', 'AbortError');
      if (value.generation !== generation || value.homeIdentity !== homeIdentity) throw new CatalogRequestError(t('catalogChanged'), 409);
      sessions = orderedSessions([...sessions, ...value.sessions.map(sessionFromRow)]).slice(0, desiredDepth);
      cursor = value.nextCursor;
    }
    if (!isCurrentFlight(slug, context.token, context.provider, context.epoch)) throw new DOMException('Stale catalog flight', 'AbortError');
    if (catalogRef.current?.generation !== generation || catalogRef.current.homeIdentity !== homeIdentity) {
      throw new CatalogRequestError(t('catalogChanged'), 409);
    }
    commit((current) => {
      let next = current;
      if (!next || next.generation !== generation || next.homeIdentity !== homeIdentity) return next;
      const index = next.projects.findIndex((project) => project.slug === slug);
      const priorPage = next.pages.get(slug);
      if (index < 0 || !priorPage) return next;
      const durableIds = new Set(sessions.map((session) => session.sessionId));
      const requiredSessions = new Map([...priorPage.requiredSessions].filter(([, session]) => !durableIds.has(session.sessionId)));
      const projects = [...next.projects];
      projects[index] = reuseProjects([projects[index]], [{ ...projects[index], sessions: visibleSessions(sessions, requiredSessions) }])[0];
      const pages = new Map(next.pages);
      pages.set(slug, { ...priorPage, headSessions, durableSessions: sessions, requiredSessions, indexedSessionCount,
        desiredDepth, nextCursor: cursor, status: 'idle', error: null });
      next = { ...next, projects: orderCatalogProjects(projects, pages), pages };
      return next;
    });
  }, [commit, isCurrentFlight, requestHeads, requestProjectPage, t]);

  const startRebase = useCallback((slug: string, desiredDepth: number, renewHead = false) => {
    if (pageFlightsRef.current.has(slug)) return;
    const token = Symbol(slug);
    const epoch = providerEpochRef.current;
    const flightProvider = provider;
    const controller = new AbortController();
    pageControllersRef.current.set(slug, controller);
    updateProject(slug, (_project, page) => ({ page: { ...page, desiredDepth, status: 'loading', error: null } }));
    const context = { token, provider: flightProvider, epoch, controller };
    pageFlightsRef.current.set(slug, { token, provider: flightProvider, epoch, controller, promise: Promise.resolve() });
    const promise = performRebase(slug, desiredDepth, renewHead, context)
      .catch((reason) => {
        if (!isCurrentFlight(slug, token, flightProvider, epoch) || (reason instanceof DOMException && reason.name === 'AbortError')) return;
        updateProject(slug, (_project, page) => ({ page: {
          ...page, desiredDepth, status: 'error', error: reason instanceof Error ? reason.message : t('loadMoreSessionsError'),
        } }));
      })
      .finally(() => {
        if (pageFlightsRef.current.get(slug)?.token === token) pageFlightsRef.current.delete(slug);
        if (pageControllersRef.current.get(slug) === controller) pageControllersRef.current.delete(slug);
      });
    pageFlightsRef.current.set(slug, { token, provider: flightProvider, epoch, controller, promise });
  }, [isCurrentFlight, performRebase, provider, t, updateProject]);
  rebaseRef.current = (slug, depth) => startRebase(slug, depth);

  const requestMore = useCallback((slug: string, increment: boolean) => {
    const current = catalogRef.current;
    const page = current?.pages.get(slug);
    if (!current || !page || !page.nextCursor || pageFlightsRef.current.has(slug)) return;
    const desiredDepth = increment ? page.desiredDepth + PROJECT_PAGE_SIZE : page.desiredDepth;
    updateProject(slug, (_project, value) => ({ page: { ...value, desiredDepth, status: 'loading', error: null } }));
    const token = Symbol(slug);
    const epoch = providerEpochRef.current;
    const flightProvider = provider;
    const controller = new AbortController();
    pageControllersRef.current.set(slug, controller);
    const generation = current.generation;
    const homeIdentity = current.homeIdentity;
    const cursor = page.nextCursor;
    const context = { token, provider: flightProvider, epoch, controller };
    pageFlightsRef.current.set(slug, { token, provider: flightProvider, epoch, controller, promise: Promise.resolve() });
    const promise = requestProjectPage(slug, cursor, controller.signal)
      .then(async (value) => {
        if (!isCurrentFlight(slug, token, flightProvider, epoch)) return;
        if (value.generation !== generation || value.homeIdentity !== homeIdentity) {
          throw new CatalogRequestError(t('catalogChanged'), 409);
        }
        if (catalogRef.current?.generation !== generation || catalogRef.current.homeIdentity !== homeIdentity) {
          throw new CatalogRequestError(t('catalogChanged'), 409);
        }
        updateProject(slug, (project, latest) => {
          const durableSessions = orderedSessions([...latest.durableSessions, ...value.sessions.map(sessionFromRow)]).slice(0, desiredDepth);
          const durableIds = new Set(durableSessions.map((session) => session.sessionId));
          const requiredSessions = new Map([...latest.requiredSessions].filter(([, session]) => !durableIds.has(session.sessionId)));
          return {
            project: { ...project, sessions: visibleSessions(durableSessions, requiredSessions) },
            page: { ...latest, durableSessions, requiredSessions, indexedSessionCount: value.indexedSessionCount,
              nextCursor: value.nextCursor, desiredDepth, status: 'idle', error: null },
          };
        });
      })
      .catch(async (reason) => {
        if (!isCurrentFlight(slug, token, flightProvider, epoch) || controller.signal.aborted) return;
        if (reason instanceof CatalogRequestError && reason.status === 409) {
          try { await performRebase(slug, desiredDepth, true, context); }
          catch (rebaseError) {
            if (!isCurrentFlight(slug, token, flightProvider, epoch)) return;
            updateProject(slug, (_project, latest) => ({ page: {
              ...latest, desiredDepth, status: 'error', error: rebaseError instanceof Error ? rebaseError.message : t('loadMoreSessionsError'),
            } }));
          }
          return;
        }
        updateProject(slug, (_project, latest) => ({ page: {
          ...latest, desiredDepth, status: 'error', error: reason instanceof Error ? reason.message : t('loadMoreSessionsError'),
        } }));
      })
      .finally(() => {
        if (pageFlightsRef.current.get(slug)?.token === token) pageFlightsRef.current.delete(slug);
        if (pageControllersRef.current.get(slug) === controller) pageControllersRef.current.delete(slug);
      });
    pageFlightsRef.current.set(slug, { token, provider: flightProvider, epoch, controller, promise });
  }, [isCurrentFlight, performRebase, provider, requestProjectPage, t, updateProject]);

  const resolveRequiredSessions = useCallback((refs: readonly RequiredSessionRef[], force = false) => {
    const canonical = [...new Map(refs.filter((ref) => ref.sessionId)
      .map((ref) => [`${ref.slug ?? ''}\0${ref.sessionId}`, { ...(ref.slug ? { slug: ref.slug } : {}), sessionId: ref.sessionId }])).values()];
    const previousKey = JSON.stringify(requiredRefsRef.current.map((ref) => `${ref.slug ?? ''}\0${ref.sessionId}`).sort());
    const nextKey = JSON.stringify(canonical.map((ref) => `${ref.slug ?? ''}\0${ref.sessionId}`).sort());
    if (!force && previousKey === nextKey) return;
    requiredRefsRef.current = canonical;
    const matches = (slug: string, sessionId: string) => canonical.some((ref) => ref.sessionId === sessionId && (!ref.slug || ref.slug === slug));
    commit((state) => {
      if (!state) return state;
      let changed = false;
      const pages = new Map(state.pages);
      const projects = state.projects.map((project) => {
        const page = pages.get(project.slug);
        if (!page) return project;
        const requiredSessions = new Map([...page.requiredSessions]
          .filter(([, session]) => matches(project.slug, session.sessionId)));
        if (requiredSessions.size === page.requiredSessions.size) return project;
        changed = true;
        pages.set(project.slug, { ...page, requiredSessions });
        return { ...project, sessions: visibleSessions(page.durableSessions, requiredSessions) };
      });
      return changed ? { ...state, projects, pages } : state;
    });
    requiredControllerRef.current?.abort();
    if (!canonical.length) { requiredControllerRef.current = null; return; }
    const controller = new AbortController();
    requiredControllerRef.current = controller;
    const request = ++requiredRequestRef.current;
    void fetch('/api/session-catalog/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, refs: canonical }), signal: controller.signal,
    }).then(async (response) => {
      const value = await response.json().catch(() => null) as unknown;
      const rows = value && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as { rows?: unknown }).rows)
        ? (value as { rows: unknown[] }).rows.filter((row): row is SessionCatalogRow => validRow(row, provider)) : null;
      if (!response.ok || !rows || controller.signal.aborted || request !== requiredRequestRef.current) return;
      commit((state) => {
        if (!state) return state;
        let changed = false;
        const pages = new Map(state.pages);
        const projects = state.projects.map((project) => {
          const page = pages.get(project.slug);
          if (!page) return project;
          const durableIds = new Set(page.durableSessions.map((session) => session.sessionId));
          const requiredSessions = new Map(rows.filter((row) => row.slug === project.slug && !durableIds.has(row.sessionId))
            .map((row) => [requiredIdentity(row.slug, row.sessionId), sessionFromRow(row)]));
          const same = requiredSessions.size === page.requiredSessions.size
            && [...requiredSessions].every(([identity, session]) => {
              const existing = page.requiredSessions.get(identity);
              return !!existing && sameSession(existing, session);
            });
          if (same) return project;
          changed = true;
          pages.set(project.slug, { ...page, requiredSessions });
          return { ...project, sessions: visibleSessions(page.durableSessions, requiredSessions) };
        });
        return changed ? { ...state, projects, pages } : state;
      });
    }).catch(() => undefined);
  }, [commit, provider]);
  refreshRequiredRef.current = () => resolveRequiredSessions(requiredRefsRef.current, true);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let controller: AbortController | null = null;
    let timer: number | null = null;
    let timeout: number | null = null;
    let forceNext = refreshNonce > 0 || retryNonce > 0;
    const request = ++requestRef.current;
    let refreshStarted = performance.now();
    const schedule = () => {
      if (cancelled) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(refresh, Math.max(0, (document.visibilityState === 'visible' ? VISIBLE_REFRESH_MS : HIDDEN_REFRESH_MS) - (performance.now() - refreshStarted)));
    };
    const refresh = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      refreshStarted = performance.now();
      if (timer !== null) { window.clearTimeout(timer); timer = null; }
      const requestController = new AbortController();
      controller = requestController;
      const timeoutMs = INITIAL_PAGE_TIMEOUT_MS;
      let timedOut = false;
      timeout = window.setTimeout(() => { timedOut = true; requestController.abort(); }, timeoutMs);
      try {
        const before = catalogRef.current;
        const forced = forceNext; forceNext = false;
        const value = await requestHeads(forced ? 'refresh' : 'conditional', requestController.signal);
        if (cancelled || requestRef.current !== request || !value) { if (value === null) setError(null); return; }
        const generationChanged = !!before && (before.generation !== value.generation || before.homeIdentity !== value.homeIdentity);
        const expanded = generationChanged
          ? [...before.pages.entries()].filter(([, page]) => page.desiredDepth > PROJECT_PAGE_SIZE).map(([slug, page]) => [slug, page.desiredDepth] as const)
          : [];
        if (generationChanged) {
          for (const flight of pageFlightsRef.current.values()) flight.controller.abort();
          pageFlightsRef.current.clear();
          pageControllersRef.current.clear();
          removedSessionCountsRef.current.clear();
        }
        commit((current) => mergeHeads(current, value));
        setError(null);
        refreshRequiredRef.current();
        for (const [slug, depth] of expanded) rebaseRef.current(slug, depth);
      } catch (reason) {
        if (!cancelled && requestRef.current === request) {
          setError(timedOut ? t('catalogTimeout', { seconds: Math.round(timeoutMs / 1000) })
            : reason instanceof Error ? reason.message : t('catalogLoadError'));
          if (!catalogRef.current) {
            const empty: ProviderCatalogState = { projects: [], pages: new Map(), generation: '', homeIdentity: '' };
            catalogRef.current = empty; setCatalog(empty);
          }
        }
      } finally {
        if (timeout !== null) window.clearTimeout(timeout);
        timeout = null; controller = null; inFlight = false; schedule();
      }
    };
    const onFocus = () => { void refresh(); };
    const onVisibility = () => { if (document.visibilityState === 'visible') void refresh(); else schedule(); };
    void refresh();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true; requestRef.current += 1; controller?.abort();
      if (timer !== null) window.clearTimeout(timer);
      if (timeout !== null) window.clearTimeout(timeout);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [commit, provider, refreshNonce, requestHeads, retryNonce, t]);

  useEffect(() => () => {
    providerEpochRef.current += 1;
    for (const controller of pageControllersRef.current.values()) controller.abort();
    pageControllersRef.current.clear();
    pageFlightsRef.current.clear();
    requiredControllerRef.current?.abort();
    pinControllerRef.current?.abort();
    pinTokensRef.current.clear();
    const activeProvider = effectProviderRef.current;
    const cached = providerCatalogCache.get(activeProvider);
    if (cached) providerCatalogCache.set(activeProvider, normalizeTransientState(cached));
  }, []);

  const setProjects = useCallback<Dispatch<SetStateAction<Project[] | null>>>((action) => {
    commit((current) => {
      const previous = current?.projects ?? null;
      const next = typeof action === 'function' ? action(previous) : action;
      if (next === null) return null;
      if (current && next === previous) return current;
      return current ? { ...current, projects: next } : { projects: next, pages: new Map(), generation: '', homeIdentity: '' };
    });
  }, [commit]);

  const removeSession = useCallback((slug: string, sessionId: string) => {
    const identity = requiredIdentity(slug, sessionId);
    const firstRemoval = !removedSessionCountsRef.current.has(identity);
    removedSessionCountsRef.current.add(identity);
    const flight = pageFlightsRef.current.get(slug);
    if (flight) {
      pageFlightsRef.current.delete(slug);
      if (pageControllersRef.current.get(slug) === flight.controller) pageControllersRef.current.delete(slug);
      flight.controller.abort();
    }
    requiredControllerRef.current?.abort();
    requiredControllerRef.current = null;
    requiredRequestRef.current += 1;
    requiredRefsRef.current = requiredRefsRef.current.filter((ref) => (
      ref.sessionId !== sessionId || (!!ref.slug && ref.slug !== slug)
    ));
    updateProject(slug, (project, page) => {
      const headSessions = page.headSessions.filter((session) => session.sessionId !== sessionId);
      const durableSessions = page.durableSessions.filter((session) => session.sessionId !== sessionId);
      const requiredSessions = new Map(page.requiredSessions); requiredSessions.delete(identity);
      return {
        project: { ...project, sessions: visibleSessions(durableSessions, requiredSessions) },
        page: {
          ...page,
          headSessions,
          durableSessions,
          requiredSessions,
          indexedSessionCount: firstRemoval ? Math.max(0, page.indexedSessionCount - 1) : page.indexedSessionCount,
          status: flight ? 'idle' : page.status,
          error: flight ? null : page.error,
        },
      };
    });
    refreshRequiredRef.current();
  }, [updateProject]);
  const removeProject = useCallback((slug: string) => commit((current) => {
    if (!current || !current.pages.has(slug)) return current;
    const pages = new Map(current.pages); pages.delete(slug);
    return { ...current, pages, projects: current.projects.filter((project) => project.slug !== slug) };
  }), [commit]);
  const renameProject = useCallback((slug: string, label: string, derivedLabel: string) => updateProject(slug, (project) => ({
    project: { ...project, label, derivedLabel },
  })), [updateProject]);
  const renameSession = useCallback((slug: string, sessionId: string, title: string, derivedTitle: string) => updateProject(slug, (project, page) => {
    const patchSession = (session: ProjectSession) => session.sessionId === sessionId ? { ...session, title, derivedTitle } : session;
    const durableSessions = page.durableSessions.map(patchSession);
    const requiredSessions = new Map([...page.requiredSessions].map(([identity, session]) => [identity, patchSession(session)]));
    return { project: { ...project, sessions: visibleSessions(durableSessions, requiredSessions) }, page: { ...page, durableSessions, requiredSessions } };
  }), [updateProject]);

  const changeProjectPins = useCallback((slug: string, change: { pinned: boolean } | { before: string | null }, optimistic: (pages: ReadonlyMap<string, InternalProjectPagingState>) => Map<string, InternalProjectPagingState>) => {
    const token = Symbol(slug); pinTokensRef.current.set(slug, token);
    const epoch = providerEpochRef.current;
    const flightProvider = provider;
    const pinController = new AbortController(); pinControllerRef.current = pinController;
    commit((state) => {
      if (!state) return state;
      const pages = optimistic(state.pages);
      return { ...state, pages, projects: orderCatalogProjects(state.projects, pages) };
    });
    const timeout = window.setTimeout(() => pinController.abort(), REQUEST_TIMEOUT_MS);
    void fetch('/api/project-pins', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider, slug, ...change }),
      signal: pinController.signal,
    }).then(async (response) => {
      const value = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(responseError(value, t('projectPinError')));
      if (pinTokensRef.current.get(slug) !== token || providerRef.current !== flightProvider || providerEpochRef.current !== epoch) return;
      pinTokensRef.current.delete(slug);
      if (pinControllerRef.current === pinController) pinControllerRef.current = null;
      commit((state) => {
        if (!state) return state;
        const pages = new Map<string, InternalProjectPagingState>();
        for (const [candidateSlug, page] of state.pages) pages.set(candidateSlug, {
          ...page,
          pinning: false,
          authoritativePinned: page.pinned,
          authoritativePinRank: page.pinRank,
        });
        return { ...state, pages, projects: orderCatalogProjects(state.projects, pages) };
      });
    }).catch(async (reason) => {
      if (pinTokensRef.current.get(slug) !== token || providerRef.current !== flightProvider || providerEpochRef.current !== epoch) return;
      const reconcileController = new AbortController();
      pinControllerRef.current = reconcileController;
      let authoritative: ProjectHeadsResponse | null = null;
      const reconcileTimeout = window.setTimeout(() => reconcileController.abort(), REQUEST_TIMEOUT_MS);
      try { authoritative = await requestHeads('unconditional', reconcileController.signal); }
      catch { /* Fall back to the most recently published authoritative pin fields. */ }
      finally { window.clearTimeout(reconcileTimeout); }
      if (pinTokensRef.current.get(slug) !== token || providerRef.current !== flightProvider || providerEpochRef.current !== epoch) return;
      pinTokensRef.current.delete(slug);
      if (pinControllerRef.current === reconcileController) pinControllerRef.current = null;
      commit((state) => {
        if (!state) return state;
        return authoritative ? reconcileAuthoritativePins(state, authoritative) : restoreAuthoritativePins(state);
      });
      window.alert(reason instanceof Error && reason.message ? reason.message : t('projectPinError'));
    }).finally(() => {
      window.clearTimeout(timeout);
    });
  }, [commit, provider, requestHeads, t]);

  const toggleProjectPin = useCallback((slug: string, pinned: boolean) => {
    const target = catalogRef.current?.pages.get(slug);
    if (!target || target.pinned === pinned || target.pinning || pinTokensRef.current.size > 0) return;
    changeProjectPins(slug, { pinned }, (current) => {
      const oldRank = current.get(slug)?.pinRank ?? null;
      const pages = new Map<string, InternalProjectPagingState>();
      for (const [candidateSlug, page] of current) {
        if (candidateSlug === slug) pages.set(candidateSlug, { ...page, pinned, pinRank: pinned ? 0 : null, pinning: true });
        else if (pinned && page.pinned) pages.set(candidateSlug, { ...page, pinRank: (page.pinRank ?? 0) + 1 });
        else if (!pinned && page.pinned && oldRank !== null && (page.pinRank ?? 0) > oldRank) pages.set(candidateSlug, { ...page, pinRank: Math.max(0, (page.pinRank ?? 0) - 1) });
        else pages.set(candidateSlug, page);
      }
      return pages;
    });
  }, [changeProjectPins]);

  const moveProjectPin = useCallback((slug: string, before: string | null) => {
    const target = catalogRef.current?.pages.get(slug);
    if (!target?.pinned || target.pinning || pinTokensRef.current.size > 0) return;
    changeProjectPins(slug, { before }, (current) => {
      const order = [...current].filter(([, page]) => page.pinned)
        .sort(([, left], [, right]) => (left.pinRank ?? 0) - (right.pinRank ?? 0)).map(([candidateSlug]) => candidateSlug);
      const ranks = new Map(movePinnedSlug(order, slug, before).map((candidateSlug, rank) => [candidateSlug, rank]));
      const pages = new Map<string, InternalProjectPagingState>();
      for (const [candidateSlug, page] of current) pages.set(candidateSlug, ranks.has(candidateSlug)
        ? { ...page, pinRank: ranks.get(candidateSlug)!, pinning: candidateSlug === slug || page.pinning } : page);
      return pages;
    });
  }, [changeProjectPins]);

  const retry = useCallback(() => { setError(null); setRetryNonce((value) => value + 1); }, []);
  const loadMore = useCallback((slug: string) => requestMore(slug, true), [requestMore]);
  const retryProject = useCallback((slug: string) => {
    const page = catalogRef.current?.pages.get(slug);
    if (!page) return;
    if (page.desiredDepth > PROJECT_PAGE_SIZE) startRebase(slug, page.desiredDepth, true);
    else requestMore(slug, false);
  }, [requestMore, startRebase]);
  return {
    projects: catalog?.projects ?? null,
    projectPages: catalog?.pages ?? EMPTY_PAGES,
    setProjects,
    error,
    retry,
    loadMore,
    retryProject,
    toggleProjectPin,
    moveProjectPin,
    removeSession,
    removeProject,
    renameProject,
    renameSession,
    setRequiredSessionRefs: resolveRequiredSessions,
    catalogGeneration: catalog?.generation || null,
  };
}

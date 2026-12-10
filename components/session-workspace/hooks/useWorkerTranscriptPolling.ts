import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applySessionTranscriptPollPage,
  type SessionTranscriptPollState,
} from '@/lib/session-transcripts/poll-state';
import type { SessionTranscriptPageClientPayload } from '@/lib/session-transcripts/page-client';
import { snapshotSessionTranscriptPages, type SessionTranscriptPageClientSnapshot } from '@/lib/session-transcripts/page-client';
import type { SessionTranscriptPageConversation } from '@/lib/session-transcripts/page-service';
import { rememberWorkerHistory, restoreWorkerHistory, workerHistoryKey } from '../workerTranscriptHistoryCache';
import { fetchWorkerPage } from '../workerPageRequest';
import { readDiagnosticJson } from '@/lib/self-debug/client';
import type { SessionTranscriptHistoryLoadProgress } from '@/lib/session-transcripts/history-load';

const SEMANTIC_HISTORY_MAX_PAGES = 12;
const SEMANTIC_HISTORY_MAX_MS = 8_000;

export interface WorkerTranscriptPollingResponse extends SessionTranscriptPageClientPayload {
  readonly conversation: SessionTranscriptPageConversation;
}

export interface UseWorkerTranscriptPollingOptions {
  readonly enabled: boolean;
  readonly url: string | null;
  readonly navigationEpoch: number;
  readonly intervalMs: number;
  readonly fetchPage?: (url: string, signal: AbortSignal) => Promise<WorkerTranscriptPollingResponse>;
  readonly earlierUrl?: (cursor: string) => string | null;
  /** Increments after Send/adoption so an old poll response cannot become current. */
  readonly sendEpoch?: number;
}

function validResponse(value: unknown): value is WorkerTranscriptPollingResponse {
  const page = value as Partial<WorkerTranscriptPollingResponse> | null;
  return !!page && page.schemaVersion === 1 && typeof page.generation === 'string'
    && Array.isArray(page.items) && Array.isArray(page.fragments) && Array.isArray(page.operations)
    && !!page.pagination && typeof page.pagination === 'object' && !!page.conversation;
}

export class WorkerTranscriptReadError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(`Live history (${status}): ${message}`);
  }
}

function changedSource(error: unknown): boolean {
  return error instanceof WorkerTranscriptReadError && error.status === 409
    && (error.code === 'page_cursor_stale' || error.code === 'page_source_changed');
}

function sourceChangedDuringRead(error: unknown): boolean {
  return error instanceof WorkerTranscriptReadError && error.status === 409
    && error.code === 'page_source_changed';
}

async function defaultFetchPage(url: string, signal: AbortSignal, validator?: { etag: string | null }): Promise<WorkerTranscriptPollingResponse | null> {
  const response = await fetchWorkerPage(url, signal, validator?.etag);
  if (response.status === 304 && validator?.etag) return null;
  if (!response.ok) {
    const detail = await readDiagnosticJson(response).catch(() => null);
    const message = typeof detail?.error === 'string' ? detail.error.slice(0, 240) : 'Read failed.';
    throw new WorkerTranscriptReadError(response.status, typeof detail?.code === 'string' ? detail.code : undefined, message);
  }
  const value = await readDiagnosticJson(response) as unknown;
  if (!validResponse(value)) throw new Error('Transcript page response is invalid.');
  if (validator && !signal.aborted) validator.etag = response.headers.get('etag');
  return value;
}

/**
 * Feature-owned worker poll lifecycle. A replacement generation remains staged
 * in the shared reducer until its required field window is complete, leaving
 * callers with the prior active snapshot rather than a partial transcript.
 */
export function useWorkerTranscriptPolling(options: UseWorkerTranscriptPollingOptions): {
  readonly state: SessionTranscriptPollState;
  readonly activeSnapshot: SessionTranscriptPageClientSnapshot;
  readonly hasEarlier: boolean;
  readonly loadingEarlier: boolean;
  readonly historyLoadProgress: SessionTranscriptHistoryLoadProgress | null;
  readonly error: Error | null;
  readonly refresh: () => Promise<void>;
  readonly retry: () => Promise<void>;
  readonly loadEarlier: () => Promise<boolean>;
} {
  const cacheUrl = !options.fetchPage && workerHistoryKey(options.url) ? options.url : null;
  const scope = `${options.url}\0${options.navigationEpoch}\0${options.sendEpoch ?? 0}`;
  const validatorRef = useRef({ scope, etag: null as string | null });
  if (validatorRef.current.scope !== scope) validatorRef.current = { scope, etag: null };
  const seed = useMemo(() => ({ ...restoreWorkerHistory(cacheUrl, options.navigationEpoch), scope }), [cacheUrl, options.navigationEpoch, scope]);
  const [ownedState, setState] = useState(seed);
  // Navigation renders before effects run. Never publish the prior session's
  // content (or save it under the new key) during that intervening render.
  const state = ownedState.scope === scope ? ownedState : seed;
  const [error, setError] = useState<Error | null>(null);
  const errorRef = useRef(error);
  errorRef.current = error;
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [historyLoadProgress, setHistoryLoadProgress] = useState<SessionTranscriptHistoryLoadProgress | null>(null);
  const stateRef = useRef(state);
  const fetchPageRef = useRef(options.fetchPage);
  fetchPageRef.current = options.fetchPage;
  const earlierUrlRef = useRef(options.earlierUrl);
  earlierUrlRef.current = options.earlierUrl;
  const requestRef = useRef(0);
  const inFlightRef = useRef(false);
  const pollingRef = useRef(false);
  const pollDoneRef = useRef<Promise<void>>(Promise.resolve());
  const waitingEarlierRef = useRef(false);
  const autoLoadedCursorRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    controllerRef.current?.abort();
    requestRef.current += 1;
    inFlightRef.current = false;
    pollingRef.current = false;
    waitingEarlierRef.current = false;
    autoLoadedCursorRef.current = null;
    validatorRef.current.etag = null;
    stateRef.current = seed;
    setState(seed);
    setError(null);
    setLoadingEarlier(false);
    setHistoryLoadProgress(null);
  }, [seed]);
  useEffect(() => {
    rememberWorkerHistory(cacheUrl, state);
  }, [cacheUrl, state.active, state.conversation, state.retainedRange]);

  const commitPage = useCallback((response: WorkerTranscriptPollingResponse, request: number, cursorMode: 'refresh' | 'earlier' | 'restore') => {
    const current = stateRef.current;
    if (current.scope !== scope) return;
    if (cursorMode === 'refresh' && current.appliedRequest > 0 && !current.staged
      && current.active.generation === response.generation
      && current.active.totalItems === response.pagination.totalItems
      && current.active.totalEntries === response.pagination.totalEntries
      && current.conversation?.representationRevision === response.conversation.representationRevision
      && snapshotSessionTranscriptPages(current.active).unresolvedEntryCount === 0) return;
    const next = { ...applySessionTranscriptPollPage({
      state: current, navigationEpoch: options.navigationEpoch, request,
      cursorMode, retainLoadedRange: !!cacheUrl, page: response, conversation: response.conversation,
    }), scope };
    // A queued older read must see the refreshed generation/cursor immediately,
    // not wait for React's passive effects to catch up.
    stateRef.current = next;
    setState(next);
  }, [cacheUrl, options.navigationEpoch, scope]);

  const refresh = useCallback(async () => {
    if (!options.enabled || !options.url) return;
    if (inFlightRef.current || waitingEarlierRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    inFlightRef.current = true;
    pollingRef.current = true;
    let releasePoll!: () => void;
    pollDoneRef.current = new Promise<void>((resolve) => { releasePoll = resolve; });
    const request = requestRef.current + 1;
    requestRef.current = request;
    try {
      let response: WorkerTranscriptPollingResponse | null;
      try {
        response = fetchPageRef.current ? await fetchPageRef.current(options.url, controller.signal) : await defaultFetchPage(options.url, controller.signal, validatorRef.current);
      } catch (reason) {
        if (!changedSource(reason) || controller.signal.aborted) throw reason;
        response = fetchPageRef.current ? await fetchPageRef.current(options.url, controller.signal) : await defaultFetchPage(options.url, controller.signal, validatorRef.current);
      }
      if (controller.signal.aborted || !mountedRef.current || requestRef.current !== request) return;
      if (response) commitPage(response, request, 'refresh');
      if (errorRef.current !== null) setError(null);
    } catch (reason) {
      if (!controller.signal.aborted && mountedRef.current && requestRef.current === request) {
        // A hot provider can append through both bounded read attempts. Keep the
        // validated last-good page and let the next ordinary poll observe it.
        if (!(sourceChangedDuringRead(reason) && stateRef.current.conversation)) {
          setError(reason instanceof Error ? reason : new Error('Transcript page polling failed.'));
        }
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (requestRef.current === request) { inFlightRef.current = false; pollingRef.current = false; }
      releasePoll();
    }
  }, [options.enabled, options.url, commitPage]);

  useEffect(() => {
    if (!options.enabled || !options.url) return;
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, options.intervalMs);
    const onFocus = () => { void refresh(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      controllerRef.current?.abort();
    };
  }, [options.enabled, options.intervalMs, options.url, refresh]);
  const retry = useCallback(async () => {
    setError(null);
    await refresh();
  }, [refresh]);
  const readEarlier = useCallback(async (automatic = false): Promise<boolean> => {
    if (waitingEarlierRef.current) return false;
    if (inFlightRef.current) {
      if (!pollingRef.current) return false;
      waitingEarlierRef.current = true;
      await pollDoneRef.current;
      if (!mountedRef.current || stateRef.current.scope !== scope) return false;
      waitingEarlierRef.current = false;
    }
    if (!mountedRef.current || stateRef.current.scope !== scope) return false;
    // A new generation may be staged while its first worker page was only a
    // fragment/update. Continue that generation first; otherwise a visible
    // last-good view can never finish its replacement window.
    if (!options.url || inFlightRef.current) return false;
    const controller = new AbortController();
    controllerRef.current = controller;
    inFlightRef.current = true;
    let request = requestRef.current + 1;
    requestRef.current = request;
    setLoadingEarlier(true);
    const initialSnapshot = snapshotSessionTranscriptPages(stateRef.current.active);
    const initialMessageIds = new Set(initialSnapshot.messages.map((message) => message.transcriptItemId).filter(Boolean));
    const initialUserIds = new Set(initialSnapshot.messages
      .filter((message) => message.role === 'user')
      .map((message) => message.transcriptItemId)
      .filter(Boolean));
    const semanticLoad = !automatic && !stateRef.current.staged;
    const startedAt = Date.now();
    let pagesLoaded = 0;
    let entriesLoaded = 0;
    let loadedAny = false;
    if (semanticLoad) setHistoryLoadProgress({
      status: 'loading', pagesLoaded: 0, entriesLoaded: 0,
      messagesAdded: 0, userTurnsAdded: 0, sameTurn: true,
    });
    try {
      let sourceRetry = 0;
      while (true) {
        const cursor = stateRef.current.staged?.nextCursor ?? stateRef.current.active.nextCursor;
        const url = cursor && earlierUrlRef.current ? earlierUrlRef.current(cursor) : null;
        if (!url) {
          if (semanticLoad) setHistoryLoadProgress(null);
          return loadedAny;
        }
        try {
          const response = await (fetchPageRef.current || defaultFetchPage)(url, controller.signal);
          if (controller.signal.aborted || !mountedRef.current || requestRef.current !== request) return false;
          if (!response) return loadedAny;
          commitPage(response, request, automatic || stateRef.current.staged ? 'restore' : 'earlier');
          loadedAny = true;
          pagesLoaded += 1;
          entriesLoaded += response.items.length + response.fragments.length + response.operations.length;
          setError(null);
          const snapshot = snapshotSessionTranscriptPages(stateRef.current.active);
          const messagesAdded = snapshot.messages.reduce((count, message) => (
            message.transcriptItemId && !initialMessageIds.has(message.transcriptItemId) ? count + 1 : count
          ), 0);
          const userTurnsAdded = snapshot.messages.reduce((count, message) => (
            message.role === 'user' && message.transcriptItemId && !initialUserIds.has(message.transcriptItemId) ? count + 1 : count
          ), 0);
          const nextCursor = stateRef.current.staged?.nextCursor ?? stateRef.current.active.nextCursor;
          const boundaryReached = userTurnsAdded > 0 || nextCursor === null;
          const limited = semanticLoad && !boundaryReached
            && (pagesLoaded >= SEMANTIC_HISTORY_MAX_PAGES || Date.now() - startedAt >= SEMANTIC_HISTORY_MAX_MS);
          if (semanticLoad) setHistoryLoadProgress(boundaryReached ? null : {
            status: limited ? 'limited' : 'loading', pagesLoaded, entriesLoaded,
            messagesAdded, userTurnsAdded, sameTurn: true,
          });
          if (!semanticLoad || boundaryReached || limited) return true;
          // Each cursor page is a distinct reducer request. Continue within the
          // same user gesture until history crosses an earlier user boundary.
          request = ++requestRef.current;
          sourceRetry = 0;
        } catch (reason) {
          if (sourceRetry > 0 || !changedSource(reason) || controller.signal.aborted) throw reason;
          sourceRetry += 1;
          // Preserve the user's request to go further back while the replacement
          // generation restores the already-loaded range through its own cursors.
          const current = stateRef.current;
          if (!automatic && !current.staged && cacheUrl && current.retainedRange) {
            const pageSize = Number(new URL(options.url, 'http://cortex.local').searchParams.get('limit')) || 200;
            const start = Math.max(0, (current.loadedStart ?? current.retainedRange.start) - pageSize);
            const next = { ...current, retainedRange: { start, depth: current.active.totalEntries - start } };
            stateRef.current = next;
            setState(next);
          }
          const latest = fetchPageRef.current ? await fetchPageRef.current(options.url, controller.signal) : await defaultFetchPage(options.url, controller.signal, validatorRef.current);
          if (controller.signal.aborted || !mountedRef.current || requestRef.current !== request) return false;
          if (latest) commitPage(latest, request, 'refresh');
          request = ++requestRef.current;
          setError(null);
        }
      }
    } catch (reason) {
      if (!controller.signal.aborted && mountedRef.current && requestRef.current === request) {
        setHistoryLoadProgress(null);
        setError(reason instanceof Error ? reason : new Error('Transcript history loading failed.'));
      }
      return false;
    } finally {
      const ownsController = controllerRef.current === controller;
      if (ownsController) controllerRef.current = null;
      if (ownsController || requestRef.current === request) inFlightRef.current = false;
      if (ownsController && mountedRef.current && stateRef.current.scope === scope) setLoadingEarlier(false);
    }
  }, [cacheUrl, commitPage, options.url, scope]);
  const loadEarlier = useCallback(() => readEarlier(false), [readEarlier]);
  const activeSnapshot = useMemo(() => snapshotSessionTranscriptPages(state.active), [state.active]);
  useEffect(() => {
    // Initial/latest pages can contain only a fragment or update. Continue the
    // staged generation through its own opaque cursor until its required
    // envelope/fields arrive; this never derives an offset from visible rows.
    const cursor = state.staged?.nextCursor
      ?? (activeSnapshot.unresolvedEntryCount > 0 ? state.active.nextCursor : null);
    const generation = state.staged?.generation ?? state.active.generation;
    const cursorKey = cursor && generation ? `${generation}\0${cursor}` : null;
    // readEarlier already waits for a running poll. Skipping here loses the
    // cursor change: an unchanged poll response will not rerun this effect.
    if (!cursorKey || autoLoadedCursorRef.current === cursorKey) return;
    autoLoadedCursorRef.current = cursorKey;
    void readEarlier(true).then((loaded) => {
      if (!loaded && autoLoadedCursorRef.current === cursorKey) autoLoadedCursorRef.current = null;
    });
  }, [activeSnapshot.unresolvedEntryCount, readEarlier, state.active.generation, state.active.nextCursor, state.staged?.generation, state.staged?.nextCursor]);
  return { state, activeSnapshot, hasEarlier: activeSnapshot.nextCursor !== null, loadingEarlier, historyLoadProgress, error, refresh, retry, loadEarlier };
}

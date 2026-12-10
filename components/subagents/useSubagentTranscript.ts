import { useEffect, useRef, useState } from 'react';
import type { Conversation } from '@/lib/types';
import { SUBAGENT_SUPPORT, type SubagentProvider } from '@/lib/subagent-support';

interface SubagentPage extends Conversation { page: { totalMessages: number; nextBefore: number | null } }

interface PageFlight {
  controller: AbortController;
  promise: Promise<SubagentPage>;
  users: number;
  abortTimer: ReturnType<typeof setTimeout> | null;
}

const MAX_CACHED_PAGES = 12;
const MAX_CACHED_PAGE_CHARS = 2 * 1024 * 1024;
const MAX_CACHED_TOTAL_CHARS = 8 * 1024 * 1024;
const pageCache = new Map<string, { page: SubagentPage; chars: number }>();
const pageFlights = new Map<string, PageFlight>();
let pageCacheChars = 0;
let pageCacheEpoch = 0;
const pageCachePurgeListeners = new Set<(revalidateMounted: boolean) => void>();

export function clearSubagentTranscriptCache(revalidateMounted = false): void {
  pageCacheEpoch += 1;
  pageCache.clear();
  pageCacheChars = 0;
  for (const flight of pageFlights.values()) {
    if (flight.abortTimer) clearTimeout(flight.abortTimer);
    flight.controller.abort();
  }
  pageFlights.clear();
  for (const listener of pageCachePurgeListeners) listener(revalidateMounted);
}

function cachePage(url: string, page: SubagentPage, chars: number): void {
  const previous = pageCache.get(url);
  if (previous) pageCacheChars -= previous.chars;
  pageCache.delete(url);
  if (chars > MAX_CACHED_PAGE_CHARS) return;
  pageCache.set(url, { page, chars });
  pageCacheChars += chars;
  while (pageCache.size > MAX_CACHED_PAGES || pageCacheChars > MAX_CACHED_TOTAL_CHARS) {
    const oldest = pageCache.keys().next().value;
    if (oldest === undefined) break;
    pageCacheChars -= pageCache.get(oldest)!.chars;
    pageCache.delete(oldest);
  }
}

function cachedPage(url: string): SubagentPage | null {
  const entry = pageCache.get(url);
  if (!entry) return null;
  pageCache.delete(url);
  pageCache.set(url, entry);
  return entry.page;
}

function samePageRevision(previous: SubagentPage | undefined, next: SubagentPage): boolean {
  return !!previous?.revision && previous.revision === next.revision
    && previous.activeTurn === next.activeTurn
    && previous.page.totalMessages === next.page.totalMessages
    && previous.page.nextBefore === next.page.nextBefore;
}

function acquirePage(url: string): { promise: Promise<SubagentPage>; release: () => void } {
  let flight = pageFlights.get(url);
  if (!flight) {
    const controller = new AbortController();
    const cacheEpoch = pageCacheEpoch;
    const created: PageFlight = {
      controller,
      users: 0,
      abortTimer: null,
      promise: fetch(url, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
        if (!response.ok) throw new Error('Could not read the sub-agent conversation.');
        const text = await response.text();
        const parsed = JSON.parse(text) as SubagentPage;
        const previous = pageCache.get(url)?.page;
        // Preserve exact message/object identities on an unchanged poll so
        // Markdown and tool rows do not rerender merely because JSON was read.
        const page = samePageRevision(previous, parsed) ? previous! : parsed;
        if (cacheEpoch === pageCacheEpoch) cachePage(url, page, text.length);
        return page;
      }),
    };
    flight = created;
    pageFlights.set(url, created);
    void created.promise.finally(() => {
      if (pageFlights.get(url) === created) pageFlights.delete(url);
    }).catch(() => undefined);
  }
  if (flight.abortTimer) {
    clearTimeout(flight.abortTimer);
    flight.abortTimer = null;
  }
  flight.users += 1;
  let released = false;
  return {
    promise: flight.promise,
    release: () => {
      if (released) return;
      released = true;
      flight!.users -= 1;
      if (flight!.users > 0 || pageFlights.get(url) !== flight) return;
      // Preserve the in-flight read across React Strict Mode's immediate
      // cleanup/remount; a real unmount still aborts on the next task.
      flight!.abortTimer = setTimeout(() => {
        if (flight!.users > 0 || pageFlights.get(url) !== flight) return;
        pageFlights.delete(url);
        flight!.controller.abort();
      }, 0);
    },
  };
}

export function useSubagentTranscript(
  provider: SubagentProvider,
  slug: string,
  sessionId: string,
  agentId: string,
  inherited: boolean,
  running: boolean,
  query: string,
  enabled = true,
) {
  const identity = `${provider}:${slug}:${sessionId}:${agentId}`;
  const url = `/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(agentId)}/page?provider=${provider}&inherited=${inherited && SUBAGENT_SUPPORT[provider].inheritedContext ? '1' : '0'}&q=${encodeURIComponent(query.trim())}`;
  const initial = pageCache.get(url)?.page ?? null;
  const [conversation, setConversation] = useState<Conversation | null>(initial);
  const [purgeEpoch, setPurgeEpoch] = useState(pageCacheEpoch);
  const [resolvedIdentity, setResolvedIdentity] = useState<string | null>(initial ? identity : null);
  const [error, setError] = useState<string | null>(null);
  const [nextBefore, setNextBefore] = useState<number | null>(initial?.page.nextBefore ?? null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const olderLoaded = useRef(false);
  const generation = useRef(0);
  const identityRef = useRef(identity);
  const olderController = useRef<AbortController | null>(null);
  useEffect(() => {
    const purge = (revalidateMounted: boolean) => {
      generation.current += 1;
      olderController.current?.abort();
      olderController.current = null;
      olderLoaded.current = false;
      setConversation(null);
      setNextBefore(null);
      setResolvedIdentity(null);
      setError(null);
      setLoadingOlder(false);
      setOlderError(null);
      if (revalidateMounted) setPurgeEpoch(pageCacheEpoch);
    };
    pageCachePurgeListeners.add(purge);
    return () => { pageCachePurgeListeners.delete(purge); };
  }, []);
  useEffect(() => {
    if (!enabled) {
      olderController.current?.abort();
      olderController.current = null;
      return;
    }
    generation.current += 1;
    const identityChanged = identityRef.current !== identity;
    identityRef.current = identity;
    const cached = cachedPage(url);
    if (cached) {
      setConversation(cached);
      setNextBefore(cached.page.nextBefore);
      setResolvedIdentity(identity);
    } else if (identityChanged) {
      setConversation(null);
      setNextBefore(null);
      setResolvedIdentity(null);
    } else {
      setNextBefore(null);
    }
    setError(null);
    setOlderError(null);
    olderLoaded.current = false;
    olderController.current?.abort();
    olderController.current = null;
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release: (() => void) | null = null;
    const load = async () => {
      if (olderLoaded.current) return;
      const requestEpoch = pageCacheEpoch;
      release?.();
      const request = acquirePage(url);
      release = request.release;
      try {
        const data = await request.promise;
        if (mounted && requestEpoch === pageCacheEpoch) {
          setConversation(data);
          setNextBefore(data.page.nextBefore);
          setResolvedIdentity(identity);
          setError(null);
        }
      } catch (cause) {
        if (mounted && requestEpoch === pageCacheEpoch
          && (!(cause instanceof DOMException) || cause.name !== 'AbortError')) {
          setError(cause instanceof Error ? cause.message : 'Could not read the sub-agent conversation.');
        }
      }
      finally {
        if (mounted && requestEpoch === pageCacheEpoch && running && !olderLoaded.current) timer = setTimeout(load, 3000);
      }
    };
    void load();
    return () => {
      mounted = false;
      release?.();
      olderController.current?.abort();
      if (timer) clearTimeout(timer);
    };
  }, [identity, url, running, enabled, purgeEpoch]);
  const loadOlder = async () => {
    if (nextBefore === null || loadingOlder) return;
    const requestGeneration = generation.current;
    olderLoaded.current = true;
    setLoadingOlder(true);
    setOlderError(null);
    olderController.current?.abort();
    const controller = new AbortController();
    olderController.current = controller;
    try {
      const response = await fetch(`${url}&before=${nextBefore}`, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Could not load earlier messages.');
      const data = await response.json() as SubagentPage;
      if (generation.current !== requestGeneration) return;
      setConversation((current) => current ? { ...current, messages: [...data.messages, ...current.messages] } : data);
      setNextBefore(data.page.nextBefore);
    } catch (cause) {
      if (generation.current === requestGeneration && (!(cause instanceof DOMException) || cause.name !== 'AbortError')) {
        setOlderError(cause instanceof Error ? cause.message : 'Could not load earlier messages.');
      }
    } finally {
      if (olderController.current === controller) olderController.current = null;
      if (generation.current === requestGeneration) setLoadingOlder(false);
    }
  };
  return {
    conversation,
    error,
    nextBefore,
    loadingOlder,
    olderError,
    loadOlder,
    transcriptReady: resolvedIdentity === identity && conversation !== null,
  };
}

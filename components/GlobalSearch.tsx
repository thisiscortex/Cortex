'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Loader2, Search } from 'lucide-react';
import { ENGINE_KINDS } from '@/lib/engines/types';
import { parseConversationDocId } from '@/lib/knowledge-graph/conversation-folder';
import type { ConversationSearchResult, EntityReference } from '@/lib/knowledge-graph/types';
import type { ConversationSearchHit, ConversationSearchState } from '@/lib/conversation-search-types';
import { RECENT_WINDOW_CONVERSATION_SEARCH_SIZE } from '@/lib/conversation-search-types';
import {
  uiConversationSourceLabel,
  type UiConversationSource,
} from '@/lib/ui-conversation-sources';
import type {
  WebConversationPage,
  WebConversationSource,
  WebConversationSummary,
} from '@/lib/web-conversation-types';
import FixableErrorBlock from './FixableErrorBlock';
import GlobalSearchFolderLabel from './GlobalSearchFolderLabel';
import GlobalSearchResultRow, { type RevealTarget } from './global-search/GlobalSearchResultRow';
import { useAppStore } from '@/lib/stores/app-store';
import { makeRevealNeedleAwayFromQuery } from '@/lib/message-reveal';
import { localTranscriptUrl, webTranscriptUrl } from './global-search/useSessionMatches';
import { AppOverlay } from './NativeViewOcclusion';
import { sidebarFolderLabelForSession } from './session-workspace/hooks/useSidebarFolders';
import useConversationSearch from './useConversationSearch';
import { useTranslations } from 'next-intl';

/**
 * Global search command palette (Cmd/Ctrl+Shift+F) for the main sessions page.
 *
 * It searches the conversation documents synced into the Obsidian-backed
 * Knowledge Graph vault and the four side-chat sources. ChatGPT/Claude use
 * their account-backed search routes. Gemini/Grok.com search the recent
 * browser-backed window plus bodies opened during this renderer session.
 */

const DEBOUNCE_MS = 220;
const MIN_WEB_SEARCH_LENGTH = 2;
const RECENT_WINDOW_SOURCES: readonly WebConversationSource[] = ['gemini', 'grok-web'];

interface RecentWindowState {
  items: WebConversationSummary[] | null;
  loading: boolean;
  error: string | null;
  loaded: boolean;
}

type SearchPick =
  | { kind: 'local'; ref: EntityReference }
  | { kind: 'web'; hit: ConversationSearchHit };

function createRecentWindowState(): Record<WebConversationSource, RecentWindowState> {
  return {
    gemini: { items: null, loading: false, error: null, loaded: false },
    'grok-web': { items: null, loading: false, error: null, loaded: false },
  };
}

function webConversationRoute(source: WebConversationSource): 'gemini' | 'grok' {
  return source === 'grok-web' ? 'grok' : 'gemini';
}

function isWebConversationPage(value: unknown): value is WebConversationPage {
  if (!value || typeof value !== 'object') return false;
  const page = value as WebConversationPage;
  return Array.isArray(page.items)
    && Number.isFinite(page.total)
    && Number.isFinite(page.limit)
    && (page.nextCursor === null || typeof page.nextCursor === 'string');
}

function mergeWindowItems(
  current: WebConversationSummary[],
  incoming: WebConversationSummary[],
): WebConversationSummary[] {
  const seen = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const item of incoming) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

async function fetchRecentConversationWindow(
  source: WebConversationSource,
  signal: AbortSignal,
): Promise<WebConversationSummary[]> {
  const route = webConversationRoute(source);
  let cursor: string | null = null;
  let items: WebConversationSummary[] = [];

  do {
    const params = new URLSearchParams({ limit: String(RECENT_WINDOW_CONVERSATION_SEARCH_SIZE) });
    if (cursor) params.set('cursor', cursor);
    const response = await fetch(`/api/${route}/conversations?${params.toString()}`, { signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !isWebConversationPage(data)) {
      throw new Error(
        typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `Could not load ${uiConversationSourceLabel(source)} conversations.`,
      );
    }
    items = mergeWindowItems(items, data.items);
    cursor = data.nextCursor;
  } while (cursor && items.length < RECENT_WINDOW_CONVERSATION_SEARCH_SIZE);

  return items.slice(0, RECENT_WINDOW_CONVERSATION_SEARCH_SIZE);
}

// Sidebar placements live in this renderer's storage, so a session moved into
// another folder is only known here; the server supplies its own project's name.
function localResultFolder(match: ConversationSearchResult['matches'][number]): string | undefined {
  const identity = parseConversationDocId(match.docId);
  const provider = ENGINE_KINDS.find((kind) => kind === identity?.provider);
  const placed = identity && provider
    ? sidebarFolderLabelForSession(provider, identity.slug, identity.sessionId)
    : undefined;
  return placed ?? match.project;
}

function webHitKey(hit: ConversationSearchHit): string {
  return `${hit.source}:${hit.id}`;
}

function webStateLabel(state: ConversationSearchState, source: UiConversationSource): string | null {
  if (state.status === 'idle') return null;
  if (state.status === 'searching') return `Searching ${uiConversationSourceLabel(source)} chats...`;
  if (state.status === 'error') return state.error || `Could not search ${uiConversationSourceLabel(source)} chats.`;
  if (state.hits.length === 0) return `No matches. ${state.capability.disclosure}`;
  return state.capability.disclosure;
}

export default function GlobalSearch({
  open,
  onClose,
  onOpenConversation,
  onOpenWebConversation,
}: {
  open: boolean;
  onClose: () => void;
  onOpenConversation: (ref: EntityReference) => void;
  onOpenWebConversation: (source: UiConversationSource, id: string, name: string) => void;
}) {
  const t = useTranslations('globalSearch');
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<ConversationSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [recentWindows, setRecentWindows] = useState(createRecentWindowState);
  const recentWindowsRef = useRef(recentWindows);
  const recentWindowLoadSequenceRef = useRef<Record<WebConversationSource, number>>({
    gemini: 0,
    'grok-web': 0,
  });
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    recentWindowsRef.current = recentWindows;
  }, [recentWindows]);

  // Reset transient state whenever the palette is (re)opened, and focus the
  // input so the user can type immediately.
  useEffect(() => {
    if (!open) return;
    setActive(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  // Debounced local Knowledge Graph search. An AbortController drops stale
  // responses so a slow earlier request can't overwrite a newer query.
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setResult(null);
      setError(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const res = await fetch(`/api/knowledge-graph/conversation-search?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Search failed');
        setResult(data);
        setActive(0);
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
        setError(e?.message || 'Search failed');
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open]);

  const webSearchReady = open && query.trim().length >= MIN_WEB_SEARCH_LENGTH;

  // Gemini/Grok.com do not expose account-wide search routes. Load a bounded
  // recent window once on demand, then the shared hook searches loaded titles
  // and any renderer-indexed bodies.
  useEffect(() => {
    if (!webSearchReady) return;
    const sourcesToLoad = RECENT_WINDOW_SOURCES.filter((source) => {
      const current = recentWindowsRef.current[source];
      return !current.loaded && !current.loading;
    });
    if (sourcesToLoad.length === 0) return;

    setRecentWindows((current) => {
      const next = { ...current };
      for (const source of sourcesToLoad) {
        next[source] = { ...next[source], loading: true, error: null };
      }
      return next;
    });

    const controllers = sourcesToLoad.map((source) => {
      const controller = new AbortController();
      const sequence = recentWindowLoadSequenceRef.current[source] + 1;
      recentWindowLoadSequenceRef.current[source] = sequence;
      void fetchRecentConversationWindow(source, controller.signal)
        .then((items) => {
          if (recentWindowLoadSequenceRef.current[source] !== sequence) return;
          setRecentWindows((current) => ({
            ...current,
            [source]: { items, loading: false, error: null, loaded: true },
          }));
        })
        .catch((value) => {
          if (recentWindowLoadSequenceRef.current[source] !== sequence) return;
          setRecentWindows((current) => ({
            ...current,
            [source]: {
              ...current[source],
              loading: false,
              error: controller.signal.aborted
                ? null
                : value instanceof Error ? value.message : `Could not load ${uiConversationSourceLabel(source)} conversations.`,
            },
          }));
        });
      return controller;
    });

    return () => {
      for (const controller of controllers) controller.abort();
    };
  }, [webSearchReady]);

  const chatgptSearch = useConversationSearch({
    source: 'chatgpt',
    query,
    enabled: open,
    minQueryLength: MIN_WEB_SEARCH_LENGTH,
  });
  const claudeSearch = useConversationSearch({
    source: 'claude',
    query,
    enabled: open,
    minQueryLength: MIN_WEB_SEARCH_LENGTH,
  });
  const geminiSearch = useConversationSearch({
    source: 'gemini',
    query,
    enabled: open,
    minQueryLength: MIN_WEB_SEARCH_LENGTH,
    windowItems: recentWindows.gemini.items ?? undefined,
    windowLoading: recentWindows.gemini.loading,
    windowError: recentWindows.gemini.error,
  });
  const grokSearch = useConversationSearch({
    source: 'grok-web',
    query,
    enabled: open,
    minQueryLength: MIN_WEB_SEARCH_LENGTH,
    windowItems: recentWindows['grok-web'].items ?? undefined,
    windowLoading: recentWindows['grok-web'].loading,
    windowError: recentWindows['grok-web'].error,
  });

  const matches = result?.matches ?? [];
  const webSections = useMemo(() => [
    { source: 'chatgpt' as const, state: chatgptSearch },
    { source: 'claude' as const, state: claudeSearch },
    { source: 'gemini' as const, state: geminiSearch },
    { source: 'grok-web' as const, state: grokSearch },
  ], [chatgptSearch, claudeSearch, geminiSearch, grokSearch]);

  const flatItems = useMemo<SearchPick[]>(() => [
    ...matches.map((ref) => ({ kind: 'local' as const, ref })),
    ...webSections.flatMap(({ state }) => (
      // Global search opens picks as conversations, so it only carries chats.
      // Non-chat ChatGPT entities (images/documents/projects) live in the
      // side-chat search, which knows how to preview them.
      state.status === 'done'
        ? state.hits.filter((hit) => hit.entity === 'chat').map((hit) => ({ kind: 'web' as const, hit }))
        : []
    )),
  ], [matches, webSections]);

  const localIndexByDocId = useMemo(() => {
    const map = new Map<string, number>();
    flatItems.forEach((item, index) => {
      if (item.kind === 'local') map.set(item.ref.docId, index);
    });
    return map;
  }, [flatItems]);

  const webIndexByKey = useMemo(() => {
    const map = new Map<string, number>();
    flatItems.forEach((item, index) => {
      if (item.kind === 'web') map.set(webHitKey(item.hit), index);
    });
    return map;
  }, [flatItems]);

  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(flatItems.length - 1, 0)));
  }, [flatItems.length]);

  const anyWebSearching = webSections.some(({ state }) => state.status === 'searching');
  const q = query.trim();

  const requestMessageReveal = useAppStore((state) => state.requestMessageReveal);

  // `reveal` names the message the user picked inside the chat; the view that
  // owns the conversation scrolls to it once it is loaded.
  const openPick = useCallback((picked: SearchPick | undefined, reveal?: RevealTarget) => {
    if (!picked) return;
    if (picked.kind === 'local') {
      const identity = parseConversationDocId(picked.ref.docId);
      if (reveal && identity) {
        requestMessageReveal({ target: { kind: 'local', provider: identity.provider, sessionId: identity.sessionId }, ...reveal });
      }
      onOpenConversation(picked.ref);
    } else {
      // A web result's own excerpt is the message that matched, so it is a target too.
      const target = reveal ?? (picked.hit.matchedOn === 'body' && picked.hit.preview
        ? { needle: makeRevealNeedleAwayFromQuery(picked.hit.preview, query), fromEnd: 0 }
        : undefined);
      if (target) requestMessageReveal({ target: { kind: 'web', source: picked.hit.source, id: picked.hit.id }, ...target });
      onOpenWebConversation(picked.hit.source, picked.hit.id, picked.hit.name);
    }
    onClose();
  }, [onClose, onOpenConversation, onOpenWebConversation, requestMessageReveal, query]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, Math.max(flatItems.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      openPick(flatItems[active]);
    }
  }, [active, flatItems, onClose, openPick]);

  if (!open) return null;

  return (
    <AppOverlay style={styles.overlay} onMouseDown={onClose}>
      <div
        style={styles.palette}
        role="dialog"
        aria-modal="true"
        aria-label={t('dialogLabel')}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div style={styles.searchRow}>
          <Search size={17} strokeWidth={2.3} aria-hidden="true" style={{ color: 'var(--cortex-text-muted)' }} />
          <input
            ref={inputRef}
            style={styles.input}
            placeholder={t('searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t('searchQueryLabel')}
          />
          {searching || anyWebSearching
            ? <Loader2 size={16} aria-hidden="true" style={{ color: 'var(--cortex-text-muted)', animation: 'spin 0.8s linear infinite' }} />
            : <kbd style={styles.kbd}>Esc</kbd>}
        </div>

        <div style={styles.body}>
          {error && (
            <FixableErrorBlock
              message={error}
              context={{ message: error, operation: 'Global conversation search' }}
              compact
            />
          )}

          {!q && !error && (
            <div style={styles.hint}>
              {t('hintDefault')}
            </div>
          )}

          {q && q.length < MIN_WEB_SEARCH_LENGTH && (
            <div style={styles.hint}>
              {t('hintMinLength', { minWebSearchLength: MIN_WEB_SEARCH_LENGTH })}
            </div>
          )}

          {q && (
            <div style={styles.section}>
              <div style={styles.sectionTitle}>{t('localTitle')}</div>
              {searching && <div style={styles.sectionHint}>{t('localSearching')}</div>}
              {!searching && result && matches.length === 0 && !error && (
                <div style={styles.sectionHint}>{t('localNoMatch', { query: result.query })}</div>
              )}
              {matches.map((ref) => {
                const index = localIndexByDocId.get(ref.docId) ?? -1;
                const folder = localResultFolder(ref);
                const identity = parseConversationDocId(ref.docId);
                const localQuery = result?.query ?? '';
                return (
                  <GlobalSearchResultRow
                    key={ref.docId}
                    title={ref.title}
                    folderLabel={folder ? <GlobalSearchFolderLabel label={folder} query={localQuery} /> : undefined}
                    snippet={ref.snippet || undefined}
                    timestamp={ref.timestamp}
                    detail={identity?.sessionId}
                    detailTitle={identity?.sessionId}
                    query={localQuery}
                    active={index === active}
                    transcriptUrl={identity ? localTranscriptUrl(identity.provider, identity.slug, identity.sessionId) : null}
                    prefetchCount
                    onOpen={(reveal) => openPick({ kind: 'local', ref }, reveal)}
                    onHover={() => setActive(index)}
                  />
                );
              })}
            </div>
          )}

          {q.length >= MIN_WEB_SEARCH_LENGTH && webSections.map(({ source, state }) => {
            const note = webStateLabel(state, source);
            if (!note) return null;
            // Global search opens picks as conversations; non-chat ChatGPT
            // entities are handled by the side-chat search, not here.
            const chatHits = state.hits.filter((hit) => hit.entity === 'chat');
            return (
              <div key={source} style={styles.section}>
                <div style={styles.sectionTitle}>{t('webTitle', { source: uiConversationSourceLabel(source) })}</div>
                {state.status !== 'done' || chatHits.length === 0 ? (
                  <div style={state.status === 'error' ? styles.error : styles.sectionHint}>{note}</div>
                ) : (
                  <>
                    <div style={styles.sectionHint}>{note}</div>
                    {chatHits.map((hit) => {
                      const index = webIndexByKey.get(webHitKey(hit)) ?? -1;
                      return (
                        <GlobalSearchResultRow
                          key={webHitKey(hit)}
                          title={hit.name}
                          snippet={hit.preview}
                          timestamp={hit.updatedAt || hit.createdAt}
                          detail={hit.matchedOn === 'body' ? t('webBodyMatch') : t('webTitleMatch')}
                          query={state.query}
                          active={index === active}
                          transcriptUrl={webTranscriptUrl(hit.source, hit.id)}
                          onOpen={(reveal) => openPick({ kind: 'web', hit }, reveal)}
                          onHover={() => setActive(index)}
                        />
                      );
                    })}
                  </>
                )}
              </div>
            );
          })}

          {q && q.length < MIN_WEB_SEARCH_LENGTH && !searching && !anyWebSearching && !error && flatItems.length === 0 && (
            <div style={styles.hint}>{t('hintNoMatch', { query: q })}</div>
          )}
        </div>

        <div style={styles.footer}>
          <span><kbd style={styles.footKbd}>↑</kbd><kbd style={styles.footKbd}>↓</kbd> {t('footerNavigate')}</span>
          <span><kbd style={styles.footKbd}>↵</kbd> {t('footerOpen')}</span>
          <span><kbd style={styles.footKbd}>esc</kbd> {t('footerClose')}</span>
        </div>
      </div>
    </AppOverlay>
  );
}

const styles: Record<string, CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 1100,
    background: 'rgba(var(--cortex-shadow), 0.55)',
    backdropFilter: 'blur(2px)',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: '12vh 16px 16px',
  },
  palette: {
    width: 'min(760px, 100%)',
    maxHeight: '76vh',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--cortex-surface)',
    border: '1px solid rgba(var(--cortex-line), 0.12)',
    borderRadius: 14,
    boxShadow: '0 24px 64px rgba(var(--cortex-shadow), 0.5)',
    overflow: 'hidden',
  },
  searchRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '14px 16px',
    borderBottom: '1px solid rgba(var(--cortex-line), 0.08)',
  },
  input: {
    flex: 1,
    border: 'none',
    outline: 'none',
    background: 'transparent',
    color: 'var(--cortex-text)',
    fontSize: 16,
  },
  kbd: {
    fontSize: 11,
    color: 'var(--cortex-text-muted)',
    border: '1px solid rgba(var(--cortex-line), 0.14)',
    borderRadius: 5,
    padding: '2px 6px',
  },
  body: { overflowY: 'auto', padding: 8 },
  section: { padding: '6px 4px 10px' },
  sectionTitle: {
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
    color: 'var(--cortex-text-faint)',
    padding: '4px 8px',
  },
  sectionHint: {
    fontSize: 12,
    color: 'var(--cortex-text-muted)',
    padding: '6px 8px 8px',
    lineHeight: 1.4,
  },
  hint: { fontSize: 13, color: 'var(--cortex-text-muted)', padding: '18px 12px', textAlign: 'center' },
  error: { fontSize: 12, color: 'var(--cortex-danger)', padding: '6px 8px 8px', lineHeight: 1.4 },
  footer: {
    display: 'flex',
    gap: 16,
    padding: '9px 14px',
    borderTop: '1px solid rgba(var(--cortex-line), 0.08)',
    fontSize: 11,
    color: 'var(--cortex-text-faint)',
  },
  footKbd: {
    fontSize: 10,
    border: '1px solid rgba(var(--cortex-line), 0.14)',
    borderRadius: 4,
    padding: '1px 4px',
    marginRight: 3,
  },
};

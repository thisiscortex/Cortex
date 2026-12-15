'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ExternalLink,
  Flame,
  Mic,
  Plus,
  RefreshCw,
  Send,
  Square,
} from 'lucide-react';
import type {
  WebConversationDetail,
  WebConversationPage,
  WebConversationSource,
  WebConversationSummary,
} from '@/lib/web-conversation-types';
import {
  GROK_WEB_NOT_READY_CODE,
  WEB_HISTORY_PROTOCOL_CHANGED_CODE,
  webConversationLoginUrl,
} from '@/lib/web-conversation-types';
import { ChatBody, ThinkingBubble, type AssistantBrand } from './ChatView';
import { WebArtifactBoundary } from './web-artifacts/WebArtifactContext';
import { withHtmlArtifacts } from './web-artifacts/LatestHtmlArtifact';
import { timeAgo } from './format';
import ConversationSearchResults, { ConversationSearchField } from './ConversationSearchResults';
import useConversationSearch from './useConversationSearch';
import {
  RECENT_WINDOW_CONVERSATION_SEARCH_SIZE,
  SIDE_CHAT_RECENT_CONVERSATION_COUNT,
} from '@/lib/conversation-search-types';
import { indexConversationBody } from '@/lib/side-chat-body-index';
import useMessageReveal from './message-reveal/useMessageReveal';
import { revealRecentlyActive } from '@/lib/message-reveal';
import { transcribeRecording } from '@/lib/voice/transcribe-recording';

const PAGE_SIZE = 50;
const REQUEST_TIMEOUT_MS = 35_000;
const GROK_CONTROL_ROUTE = '/api/grok/control';
const GROK_NOT_READY_RETRY_DELAY_MS = 1_200;
const LONG_SEND_STATUS_DELAY_MS = 5_000;

interface RequestFailure {
  message: string;
  code?: string;
  actionUrl?: string;
}

interface ConversationView {
  summary: WebConversationSummary;
  detail: WebConversationDetail | null;
  loading: boolean;
  error: RequestFailure | null;
}

interface PopupSourceState {
  page: WebConversationPage | null;
  listLoading: boolean;
  listError: RequestFailure | null;
  loadingMore: boolean;
  loadMoreError: RequestFailure | null;
  seeAll: boolean;
  searchQuery: string;
  view: ConversationView | null;
  draft: string;
  sending: boolean;
  sendStartedAt: number | null;
  sendError: RequestFailure | null;
  pendingSend: { message: string; priorUserCount: number } | null;
}

interface RequestSlot {
  sequence: number;
  controller: AbortController | null;
}

interface ReadConversationOptions {
  focusDialog?: boolean;
}

interface SourceDefinition {
  routeName: 'gemini' | 'grok';
  productName: string;
  source: WebConversationSource;
  brand: AssistantBrand;
}

const DEFINITIONS: Record<WebConversationSource, SourceDefinition> = {
  gemini: {
    routeName: 'gemini',
    productName: 'Gemini',
    source: 'gemini',
    brand: 'gemini',
  },
  'grok-web': {
    routeName: 'grok',
    productName: 'Grok.com',
    source: 'grok-web',
    brand: 'grok',
  },
};

function createSourceState(): PopupSourceState {
  return {
    page: null,
    listLoading: false,
    listError: null,
    loadingMore: false,
    loadMoreError: null,
    seeAll: false,
    searchQuery: '',
    view: null,
    draft: '',
    sending: false,
    sendStartedAt: null,
    sendError: null,
    pendingSend: null,
  };
}

function createSourceStates(): Record<WebConversationSource, PopupSourceState> {
  return {
    gemini: createSourceState(),
    'grok-web': createSourceState(),
  };
}

function createRequestSlots(): Record<WebConversationSource, RequestSlot> {
  return {
    gemini: { sequence: 0, controller: null },
    'grok-web': { sequence: 0, controller: null },
  };
}

function removeUnconfirmedOptimism<T extends { role: string; text: string }>(
  messages: T[],
  pendingSend: { message: string; priorUserCount: number },
): T[] {
  let userCount = 0;
  let optimisticIndex = -1;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    if (userCount >= pendingSend.priorUserCount && message.text.trim() === pendingSend.message.trim()) {
      optimisticIndex = index;
      break;
    }
    userCount += 1;
  }
  if (optimisticIndex < 0) return messages;
  const laterUserExists = messages.slice(optimisticIndex + 1).some((message) => message.role === 'user');
  return laterUserExists
    ? messages.filter((_, index) => index !== optimisticIndex)
    : messages.slice(0, optimisticIndex);
}

export interface WebConversationPopupProps {
  source: WebConversationSource;
  active: boolean;
  open: boolean;
  requestedConversation?: { id: string; name: string; nonce: number } | null;
  activeKey: string | null;
  mainChatBusy: boolean;
  unconfirmedConversationKeys: Readonly<Record<string, unknown>>;
  onClose: () => void;
  onOpenConversation: (
    summary: WebConversationSummary,
    detail: WebConversationDetail,
    draft: string,
  ) => void;
  onViewConversationChange?: (conversationId: string | null) => void;
  renderConversationImportControl?: (input: {
    source: WebConversationSource;
    conversationId: string;
    disabled: boolean;
  }) => ReactNode;
  onOpenLogin: (url: string) => Promise<void>;
  onOpenInternalBrowser: (url: string) => void | Promise<void>;
  onToggleUsage: () => void;
  launcherRef: RefObject<HTMLButtonElement | null>;
}

/**
 * Modeless, text-only side chat for existing Gemini and Grok.com threads.
 *
 * Keep this component mounted and change `active` when the local provider
 * changes. State is isolated by source, and an in-flight send is deliberately
 * never aborted by minimize/provider-switch lifecycle changes.
 */
import { useTranslations } from 'next-intl';

export function WebConversationPopup({
  source,
  active,
  open,
  requestedConversation,
  activeKey,
  mainChatBusy,
  unconfirmedConversationKeys,
  onClose,
  onOpenConversation,
  onViewConversationChange,
  renderConversationImportControl,
  onOpenLogin,
  onOpenInternalBrowser,
  onToggleUsage,
  launcherRef,
}: WebConversationPopupProps) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('webConversations');
  const definition = DEFINITIONS[source];
  const dialogId = useId();
  const titleId = `${dialogId}-title`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const listRequestsRef = useRef(createRequestSlots());
  const loadMoreRequestsRef = useRef(createRequestSlots());
  const readRequestsRef = useRef(createRequestSlots());
  const sendSequenceRef = useRef<Record<WebConversationSource, number>>({ gemini: 0, 'grok-web': 0 });
  const sendInFlightRef = useRef<Record<WebConversationSource, boolean>>({ gemini: false, 'grok-web': false });
  const [stateBySource, setStateBySource] = useState(createSourceStates);
  const stateBySourceRef = useRef(stateBySource);
  const state = stateBySource[source];
  const view = state.view;
  const renderedViewMessages = useMemo(() => withHtmlArtifacts(view?.detail?.messages ?? null), [view?.detail?.messages]);
  const conversationKey = view ? `${source}:${view.summary.id}` : null;
  useMessageReveal({
    scope: view ? { kind: 'web', source, id: view.summary.id } : null,
    rootRef: bodyRef,
    messages: renderedViewMessages,
    onNotFound: () => {
      if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    },
  });
  const claimedByMain = !!conversationKey && activeKey === conversationKey;
  const visible = active && open;
  const sendElapsedSeconds = useElapsedSeconds(state.sending ? state.sendStartedAt : null);
  const searchQuery = state.searchQuery.trim();
  const searchWindowLimit = RECENT_WINDOW_CONVERSATION_SEARCH_SIZE;
  const loadingSearchWindow = !!searchQuery
    && !!state.page?.nextCursor
    && (state.page?.items.length ?? 0) < searchWindowLimit
    && !state.loadMoreError;
  const searchState = useConversationSearch({
    source,
    query: state.searchQuery,
    windowItems: state.page?.items,
    windowLoading: loadingSearchWindow || state.loadingMore,
    windowError: searchQuery ? state.loadMoreError?.message ?? null : null,
    enabled: visible && !view && !state.listError && !!state.page,
  });
  const usingSearch = searchState.status !== 'idle';

  const updateSourceState = useCallback((
    target: WebConversationSource,
    update: (current: PopupSourceState) => PopupSourceState,
  ) => {
    if (!mountedRef.current) return;
    setStateBySource((current) => {
      const nextForSource = update(current[target]);
      if (nextForSource === current[target]) return current;
      const next = { ...current, [target]: nextForSource };
      stateBySourceRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    stateBySourceRef.current = stateBySource;
  }, [stateBySource]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const slots of [listRequestsRef.current, loadMoreRequestsRef.current, readRequestsRef.current]) {
        for (const target of ['gemini', 'grok-web'] as const) slots[target].controller?.abort();
      }
      // There is intentionally no send AbortController. The remote turn must
      // be allowed to settle even if its popup is minimized or deactivated.
    };
  }, []);

  const restorePendingSendDraft = useCallback((
    target: WebConversationSource,
    focusComposer: boolean,
  ) => {
    updateSourceState(target, (current) => {
      if (!current.pendingSend) return current;
      const pendingSend = current.pendingSend;
      return {
        ...current,
        draft: pendingSend.message,
        sending: false,
        sendStartedAt: null,
        sendError: null,
        pendingSend: null,
        view: current.view?.detail
          ? {
            ...current.view,
            detail: {
              ...current.view.detail,
              messages: removeUnconfirmedOptimism(current.view.detail.messages, pendingSend),
            },
          }
          : current.view,
      };
    });
    if (focusComposer) window.requestAnimationFrame(() => composerRef.current?.focus());
  }, [updateSourceState]);

  const refreshList = useCallback(async (target: WebConversationSource) => {
    if (target === 'grok-web') {
      const authStatus = await requestGrokControl<boolean | null>('auth-status', t('couldNotCheckSession')).catch((error) => {
        if (mountedRef.current) console.warn('[grok-web] auth preflight failed:', error);
        return null;
      });
      if (authStatus === false) {
        updateSourceState(target, (current) => ({
          ...current,
          page: null,
          listLoading: false,
          listError: grokLoginRequiredFailure(),
          loadingMore: false,
          loadMoreError: null,
          seeAll: false,
        }));
        return;
      }
    }
    const targetDefinition = DEFINITIONS[target];
    cancelRequest(loadMoreRequestsRef.current[target]);
    const request = beginTimedRequest(listRequestsRef.current[target]);
    updateSourceState(target, (current) => ({
      ...current,
      page: null,
      listLoading: true,
      listError: null,
      loadingMore: false,
      loadMoreError: null,
      seeAll: false,
    }));

    try {
      const page = await runWithGrokNotReadyRetry(target, request, async () => {
        const response = await fetch(
          `/api/${targetDefinition.routeName}/conversations?limit=${PAGE_SIZE}`,
          { signal: request.controller.signal },
        );
        return readJsonResponse(
          response,
          isWebConversationPage,
          t('failedToLoadConversations', { productName: targetDefinition.productName }),
        );
      });
      if (!request.isCurrent()) return;
      updateSourceState(target, (current) => ({
        ...current,
        page,
        listLoading: false,
        listError: null,
      }));
    } catch (value) {
      if (!request.isCurrent()) return;
      updateSourceState(target, (current) => ({
        ...current,
        page: null,
        listLoading: false,
        listError: request.timedOut()
          ? { message: t('timedOutLoadingConversations', { productName: targetDefinition.productName }) }
          : toRequestFailure(value, t('failedToLoadConversationsFallback', { productName: targetDefinition.productName })),
      }));
    } finally {
      request.finish();
    }
  }, [updateSourceState]);

  const loadMore = useCallback(async (target: WebConversationSource) => {
    const current = stateBySourceRef.current[target];
    const cursor = current.page?.nextCursor;
    if (!cursor || current.loadingMore) return;
    const targetDefinition = DEFINITIONS[target];
    const request = beginTimedRequest(loadMoreRequestsRef.current[target]);
    updateSourceState(target, (value) => ({ ...value, loadingMore: true, loadMoreError: null }));

    try {
      const response = await fetch(
        `/api/${targetDefinition.routeName}/conversations?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(cursor)}`,
        { signal: request.controller.signal },
      );
      const page = await readJsonResponse(
        response,
        isWebConversationPage,
        t('failedToLoadMore', { productName: targetDefinition.productName }),
      );
      if (!request.isCurrent()) return;
      updateSourceState(target, (value) => {
        if (!value.page) return { ...value, loadingMore: false };
        return {
          ...value,
          page: {
            ...page,
            items: mergeConversationPages(value.page.items, page.items),
            total: Math.max(value.page.total, page.total),
          },
          loadingMore: false,
          loadMoreError: null,
        };
      });
    } catch (value) {
      if (!request.isCurrent()) return;
      updateSourceState(target, (currentValue) => ({
        ...currentValue,
        loadingMore: false,
        loadMoreError: request.timedOut()
          ? { message: t('timedOutLoadingMore', { productName: targetDefinition.productName }) }
          : toRequestFailure(value, t('failedToLoadMoreFallback', { productName: targetDefinition.productName })),
      }));
    } finally {
      request.finish();
    }
  }, [updateSourceState]);

  useEffect(() => {
    if (
      !visible
      || view
      || !searchQuery
      || !state.page?.nextCursor
      || state.loadingMore
      || state.loadMoreError
      || state.page.items.length >= RECENT_WINDOW_CONVERSATION_SEARCH_SIZE
    ) return;
    void loadMore(source);
  }, [
    loadMore,
    searchQuery,
    source,
    state.loadingMore,
    state.loadMoreError,
    state.page?.items.length,
    state.page?.nextCursor,
    view,
    visible,
  ]);

  const readConversation = useCallback(async (
    target: WebConversationSource,
    summary: WebConversationSummary,
    options: ReadConversationOptions = {},
  ) => {
    const targetDefinition = DEFINITIONS[target];
    if (target === 'grok-web') {
      const authStatus = await requestGrokControl<boolean | null>('auth-status', t('couldNotCheckSession')).catch((error) => {
        if (mountedRef.current) console.warn('[grok-web] auth preflight failed:', error);
        return null;
      });
      if (authStatus === false) {
        updateSourceState(target, (current) => ({
          ...current,
          view: { summary, detail: null, loading: false, error: grokLoginRequiredFailure() },
        }));
        if (options.focusDialog) window.requestAnimationFrame(() => dialogRef.current?.focus());
        return;
      }
    }
    const request = beginTimedRequest(readRequestsRef.current[target]);
    updateSourceState(target, (current) => ({
      ...current,
      // Preserve an ordinary same-thread draft while a minimized transcript is
      // reread. An ambiguous send stays visibly blocked until a successful
      // canonical response proves whether the provider accepted it.
      draft: current.view?.summary.id === summary.id ? current.draft : '',
      sendError: current.view?.summary.id === summary.id ? current.sendError : null,
      pendingSend: current.view?.summary.id === summary.id ? current.pendingSend : null,
      view: { summary, detail: null, loading: true, error: null },
    }));
    if (options.focusDialog) window.requestAnimationFrame(() => dialogRef.current?.focus());

    try {
      const detail = await runWithGrokNotReadyRetry(target, request, async () => {
        const response = await fetch(
          `/api/${targetDefinition.routeName}/conversation/${encodeURIComponent(summary.id)}`,
          { signal: request.controller.signal },
        );
        return readJsonResponse(
          response,
          isWebConversationDetail,
          t('failedToLoadThis', { productName: targetDefinition.productName }),
        );
      });
      if (!request.isCurrent()) return;
      indexConversationBody(target, summary.id, detail.messages);
      updateSourceState(target, (current) => {
        if (current.view?.summary.id !== summary.id) return current;
        const nextSummary = withDetailTitle(current.view.summary, detail);
        const pendingSend = current.pendingSend;
        const canonicalUsers = pendingSend
          ? detail.messages.filter((message) => message.role === 'user')
          : [];
        const acceptedPendingSend = pendingSend
          ? canonicalUsers
            .slice(pendingSend.priorUserCount)
            .some((message) => message.text.trim() === pendingSend.message.trim())
          : false;
        // An unchanged first read does not prove absence: the provider can
        // publish a timed-out turn later, and it may normalize visible text.
        // Only an exact canonical match resolves automatically.
        const uncertainPendingSend = !!pendingSend && !acceptedPendingSend;
        return {
          ...current,
          page: updatePageSummary(current.page, nextSummary),
          // A successful read can prove acceptance for an uncertain send only
          // when the exact new user turn is present. Any nonmatch remains
          // ambiguous because the provider may publish or normalize it later.
          draft: pendingSend
            ? (acceptedPendingSend ? '' : pendingSend.message)
            : current.draft,
          sendError: uncertainPendingSend
            ? current.sendError || {
              message: t('conversationChangedConfirm'),
            }
            : null,
          pendingSend: uncertainPendingSend ? pendingSend : null,
          view: { summary: nextSummary, detail, loading: false, error: null },
        };
      });
    } catch (value) {
      if (!request.isCurrent()) return;
      updateSourceState(target, (current) => {
        if (current.view?.summary.id !== summary.id) return current;
        return {
          ...current,
          view: {
            ...current.view,
            detail: null,
            loading: false,
            error: request.timedOut()
              ? { message: t('timedOutLoadingThis', { productName: targetDefinition.productName }) }
              : toRequestFailure(value, t('failedToLoadThisFallbackDot', { productName: targetDefinition.productName })),
          },
        };
      });
    } finally {
      request.finish();
    }
  }, [updateSourceState]);

  const requestedConversationNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!requestedConversation) return;
    if (requestedConversationNonceRef.current === requestedConversation.nonce) return;
    requestedConversationNonceRef.current = requestedConversation.nonce;
    void readConversation(source, {
      id: requestedConversation.id,
      name: requestedConversation.name,
    }, { focusDialog: true });
  }, [readConversation, requestedConversation, source]);

  const sendMessage = useCallback(async (target: WebConversationSource) => {
    const current = stateBySourceRef.current[target];
    const view = current.view;
    const message = current.draft.trim();
    const key = view ? `${target}:${view.summary.id}` : null;
    if (
      !view?.detail
      || view.loading
      || view.error
      || current.sendError
      || current.pendingSend
      || !message
      || sendInFlightRef.current[target]
      || !!(key && unconfirmedConversationKeys[key])
      || activeKey === key
    ) return;

    const targetDefinition = DEFINITIONS[target];
    const conversationId = view.summary.id;
    const priorUserCount = view.detail.messages.filter((item) => item.role === 'user').length;
    const sendId = ++sendSequenceRef.current[target];
    sendInFlightRef.current[target] = true;
    updateSourceState(target, (value) => {
      if (!value.view?.detail || value.view.summary.id !== conversationId) return value;
      return {
        ...value,
        sending: true,
        sendStartedAt: Date.now(),
        sendError: null,
        pendingSend: { message, priorUserCount },
        view: {
          ...value.view,
          detail: {
            ...value.view.detail,
            messages: [
              ...value.view.detail.messages,
              { role: 'user', text: message, timestamp: new Date().toISOString() },
            ],
          },
        },
      };
    });

    try {
      // Deliberately omit an AbortSignal: hiding the popup or switching local
      // providers must not turn a client lifecycle change into a remote Stop.
      const response = await fetch(
        `/api/${targetDefinition.routeName}/conversation/${encodeURIComponent(conversationId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message }),
        },
      );
      const detail = await readCanonicalConversation(response, targetDefinition.productName);
      if (sendSequenceRef.current[target] !== sendId) return;
      indexConversationBody(target, conversationId, detail.messages);
      updateSourceState(target, (value) => {
        if (value.view?.summary.id !== conversationId) return { ...value, sending: false, sendStartedAt: null };
        const nextSummary = withDetailTitle(value.view.summary, detail);
        return {
          ...value,
          page: updatePageSummary(value.page, nextSummary),
          draft: '',
          sending: false,
          sendStartedAt: null,
          sendError: null,
          pendingSend: null,
          // Gemini/Grok return the canonical conversation after the provider
          // turn settles. Replace the transcript instead of appending guesses.
          view: { summary: nextSummary, detail, loading: false, error: null },
        };
      });
      window.requestAnimationFrame(() => composerRef.current?.focus());
    } catch (value) {
      if (sendSequenceRef.current[target] !== sendId) return;
      updateSourceState(target, (currentValue) => {
        if (currentValue.view?.summary.id !== conversationId) return { ...currentValue, sending: false, sendStartedAt: null };
        return {
          ...currentValue,
          sending: false,
          sendStartedAt: null,
          sendError: toRequestFailure(value, `Could not send the message to ${targetDefinition.productName}.`),
        };
      });
      window.requestAnimationFrame(() => {
        const errorAction = dialogRef.current?.querySelector<HTMLElement>('[role="alert"] button');
        (errorAction || dialogRef.current)?.focus();
      });
    } finally {
      if (sendSequenceRef.current[target] === sendId) sendInFlightRef.current[target] = false;
    }
  }, [activeKey, unconfirmedConversationKeys, updateSourceState]);

  // A fresh first page is requested whenever the popup's list becomes visible.
  // There is no timer/background polling.
  useEffect(() => {
    if (!active || !open || state.view) return;
    void refreshList(source);
  }, [active, open, refreshList, source, state.view?.summary.id]);

  useEffect(() => {
    if (!visible || source !== 'grok-web') return;
    void requestGrokControl('warm', 'Could not warm the Grok transport page.').catch(() => {});
  }, [source, visible]);

  const previousVisibleRef = useRef(false);
  const previousSourceRef = useRef(source);
  useEffect(() => {
    const wasVisible = previousVisibleRef.current;
    const sourceChanged = previousSourceRef.current !== source;
    previousVisibleRef.current = visible;
    previousSourceRef.current = source;

    if (visible && (!wasVisible || sourceChanged)) {
      const current = stateBySourceRef.current[source];
      if (current.view && !sendInFlightRef.current[source]) {
        // A minimized/provider-switched transcript can change elsewhere. Make
        // reopening it a fresh canonical read before its composer is usable.
        void readConversation(source, current.view.summary);
      }
    }

    const frame = window.requestAnimationFrame(() => {
      if (visible && (!wasVisible || sourceChanged)) dialogRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [readConversation, source, visible]);

  useEffect(() => {
    return window.claudeSessions?.internalBrowser?.onWebSessionRestored?.((payload) => {
      if (!visible || source !== 'grok-web' || payload?.source !== 'grok-web') return;
      const current = stateBySourceRef.current['grok-web'];
      const sendFailure = current.sendError;
      if (current.pendingSend && isSessionRecoveryFailure(sendFailure)) {
        restorePendingSendDraft('grok-web', false);
        if (current.view) void readConversation('grok-web', current.view.summary);
        return;
      }
      if (current.view?.error && isSessionRecoveryFailure(current.view.error)) {
        void readConversation('grok-web', current.view.summary);
        return;
      }
      if (current.listError && isSessionRecoveryFailure(current.listError)) {
        void refreshList('grok-web');
      }
    });
  }, [readConversation, refreshList, restorePendingSendDraft, source, visible]);

  const previousClaimedByMainRef = useRef(claimedByMain);
  useEffect(() => {
    const wasClaimedByMain = previousClaimedByMainRef.current;
    previousClaimedByMainRef.current = claimedByMain;
    if (!visible || !wasClaimedByMain || claimedByMain || sendInFlightRef.current[source]) return;
    const current = stateBySourceRef.current[source];
    if (current.view) {
      // The main chat may have changed this thread while it owned it. Before a
      // still-open popup becomes writable again, reconcile that retained view.
      void readConversation(source, current.view.summary);
    }
  }, [claimedByMain, readConversation, source, visible]);

  useEffect(() => {
    onViewConversationChange?.(active && open ? view?.summary.id || null : null);
  }, [active, onViewConversationChange, open, view?.summary.id]);

  useEffect(() => {
    if (!visible || !state.view) return;
    const frame = window.requestAnimationFrame(() => {
      // A Global Search match is about to scroll this view to its message.
      if (revealRecentlyActive()) return;
      if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [source, state.sending, state.view?.detail, state.view?.summary.id, visible]);

  const backToList = useCallback(() => {
    const currentState = stateBySourceRef.current[source];
    if (sendInFlightRef.current[source] || currentState.pendingSend) return;
    cancelRequest(readRequestsRef.current[source]);
    updateSourceState(source, (current) => ({
      ...current,
      view: null,
      draft: '',
      sendStartedAt: null,
      sendError: null,
      pendingSend: null,
    }));
    window.requestAnimationFrame(() => dialogRef.current?.focus());
  }, [source, updateSourceState]);

  const expandConversation = useCallback(() => {
    const current = stateBySourceRef.current[source];
    const view = current.view;
    if (
      !view?.detail
      || current.sendError
      || sendInFlightRef.current[source]
      || mainChatBusy
      || activeKey === `${source}:${view.summary.id}`
    ) return;
    // Read the rendered value as well as the state ref. A click can arrive in
    // the same task as the input's final change event, before React commits the
    // corresponding state update, and the visible draft must still transfer.
    const draft = composerRef.current?.value ?? current.draft;
    // The main chat becomes the owner. Return the popup to its list so a later
    // reopen cannot expose the handed-off snapshot as a writable transcript.
    updateSourceState(source, (value) => ({
      ...value,
      view: null,
      draft: '',
      sendStartedAt: null,
      sendError: null,
      pendingSend: null,
    }));
    // Preserve an unsent side-chat draft when ownership moves to the main
    // transcript. The parent delivers it through ChatView's keyed composer
    // command after opening the canonical conversation.
    onOpenConversation(view.summary, view.detail, draft);
    onClose();
  }, [activeKey, mainChatBusy, onClose, onOpenConversation, source, updateSourceState]);

  const resolvePendingSend = useCallback((resolution: 'restore' | 'accepted') => {
    if (resolution === 'restore') {
      restorePendingSendDraft(source, true);
      return;
    }
    updateSourceState(source, (current) => {
      if (!current.pendingSend) return current;
      return {
        ...current,
        draft: '',
        sendStartedAt: null,
        sendError: null,
        pendingSend: null,
        view: current.view,
      };
    });
    window.requestAnimationFrame(() => composerRef.current?.focus());
  }, [restorePendingSendDraft, source, updateSourceState]);

  const reconnectGrokTransport = useCallback(async () => {
    const current = stateBySourceRef.current['grok-web'];
    if (current.pendingSend) restorePendingSendDraft('grok-web', false);
    await requestGrokControl('reconnect', 'Could not reconnect the Grok transport page.');
    const next = stateBySourceRef.current['grok-web'];
    if (next.view) {
      await readConversation('grok-web', next.view.summary, { focusDialog: true });
      return;
    }
    await refreshList('grok-web');
  }, [readConversation, refreshList, restorePendingSendDraft]);

  const submit = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(source);
  }, [sendMessage, source]);

  const closeWithFocusReturn = useCallback(() => {
    onClose();
    window.requestAnimationFrame(() => launcherRef.current?.focus());
  }, [launcherRef, onClose]);

  if (!active) return null;

  if (!open) return null;

  const blockedByMainRecovery = !!view
    && !!unconfirmedConversationKeys[`${source}:${view.summary.id}`];
  const composerDisabled = !view?.detail
    || view.loading
    || !!view.error
    || state.sending
    || !!state.sendError
    || !!state.pendingSend
    || claimedByMain
    || blockedByMainRecovery;
  const visibleConversations = state.page
    ? state.seeAll
      ? state.page.items
      : state.page.items.slice(0, SIDE_CHAT_RECENT_CONVERSATION_COUNT)
    : [];

  return (
    <div
      ref={dialogRef}
      id={dialogId}
      className="web-chat-popup"
      role="dialog"
      aria-modal={false}
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        closeWithFocusReturn();
      }}
    >
      <div className="web-chat-popup-header">
        {view && (
          <button
              type="button"
              className="web-chat-popup-icon-btn"
              onClick={onToggleUsage}
              title={t('usage')}
              aria-label={t('openUsage')}
            >
              <Flame size={14} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
        {view && (
          <button
            type="button"
            className="web-chat-popup-icon-btn"
            onClick={backToList}
            disabled={state.sending || !!state.pendingSend}
            title={t('backToConversations')}
            aria-label={t('backToConversations')}
          >
            <ChevronLeft size={16} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
        <span id={titleId} className="web-chat-popup-title">
          {view ? view.summary.name : definition.productName}
        </span>
        {!view && (
          <button
            type="button"
            className="web-chat-popup-icon-btn"
            onClick={() => void refreshList(source)}
            disabled={state.listLoading}
            title={t('refreshConversations')}
            aria-label={t('refreshProductConversations', { productName: definition.productName })}
          >
            <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
        {view && (
          <button
            type="button"
            className="web-chat-popup-icon-btn"
            onClick={expandConversation}
            disabled={mainChatBusy || state.sending || !view.detail || !!view.error || !!state.sendError || claimedByMain}
            title={t('openAsFullChat')}
            aria-label={t('openAsFullChat')}
          >
            <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
        {view && renderConversationImportControl?.({
          source,
          conversationId: view.summary.id,
          disabled: state.sending || claimedByMain,
        })}
        <button
          type="button"
          className="web-chat-popup-icon-btn"
          onClick={closeWithFocusReturn}
          title={ui('minimize')}
          aria-label={ui('minimizeValueChat', { value: definition.productName })}
        >
          <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      <div
        ref={bodyRef}
        className="web-chat-popup-body"
        aria-busy={state.listLoading || !!view?.loading || state.sending}
      >
        {view ? (
          view.error ? (
            <FailurePanel
              source={source}
              failure={view.error}
              title={ui('couldNotLoadValue', { value: definition.productName })}
              productName={definition.productName}
              loginUrl={webConversationLoginUrl(source)}
              retryLabel="Retry"
              onRetry={() => void readConversation(source, view.summary, { focusDialog: true })}
              onOpenLogin={onOpenLogin}
              onReconnect={source === 'grok-web' ? reconnectGrokTransport : undefined}
            />
          ) : (
            <>
              {!!view.detail?.warnings?.length && (
                <div className="transcript-warning" role="status">
                  {view.detail.warnings.map((warning) => <span key={warning}>{warning}</span>)}
                </div>
              )}
              <WebArtifactBoundary owner={`${source}:${view.summary.id}`} onOpenUrl={onOpenInternalBrowser}>
                <ChatBody
                  messages={renderedViewMessages}
                  loading={view.loading}
                  error={null}
                  emptyText="No messages found."
                  source={definition.source}
                  brand={definition.brand}
                  responding={state.sending}
                />
              </WebArtifactBoundary>
              {state.sending && view.detail && (
                <div className="web-chat-popup-send-status" role="status" aria-live="polite" aria-label={ui('valueIsReplying', { value: definition.productName })}>
                  <ThinkingBubble brand={definition.brand} />
                  <div className="web-chat-popup-send-copy">
                    {sendElapsedSeconds >= Math.ceil(LONG_SEND_STATUS_DELAY_MS / 1000)
                      ? t('waitingForReply', { productName: definition.productName, seconds: sendElapsedSeconds })
                      : t('sending')}
                  </div>
                </div>
              )}
            </>
          )
        ) : state.listError ? (
          <FailurePanel
            source={source}
            failure={state.listError}
            title={ui('couldNotLoadValue', { value: definition.productName })}
            productName={definition.productName}
            loginUrl={webConversationLoginUrl(source)}
            retryLabel="Retry"
            onRetry={() => void refreshList(source)}
            onOpenLogin={onOpenLogin}
            onReconnect={source === 'grok-web' ? reconnectGrokTransport : undefined}
          />
        ) : state.listLoading || !state.page ? (
          <div className="loading" role="status">Fetching conversations from {definition.productName}…</div>
        ) : state.page.items.length === 0 ? (
          <div className="loading">{ui('no')} {definition.productName} conversations found.</div>
        ) : (
          <>
            <div className="web-chat-popup-section-label">Recent chats</div>
            <ConversationSearchField
              source={source}
              value={state.searchQuery}
              onChange={(value) => updateSourceState(source, (current) => ({ ...current, searchQuery: value }))}
            />
            {usingSearch ? (
              <ConversationSearchResults
                source={source}
                state={searchState}
                activeKey={activeKey}
                onOpenResult={(hit) => void readConversation(source, {
                  id: hit.id,
                  name: hit.name,
                  updatedAt: hit.updatedAt,
                  createdAt: hit.createdAt,
                }, { focusDialog: true })}
              />
            ) : visibleConversations.map((conversation) => {
              const meta = [conversation.pinned ? 'Pinned' : '', timeAgo(conversation.updatedAt)].filter(Boolean).join(' · ');
              return (
                <button
                  key={conversation.id}
                  type="button"
                  className={`web-conversation-popup-row conv-item${activeKey === `${source}:${conversation.id}` ? ' active' : ''}`}
                  onClick={() => void readConversation(source, conversation, { focusDialog: true })}
                >
                  <div className="conv-title">{conversation.name}</div>
                  {!!meta && <div className="conv-preview">{meta}</div>}
                </button>
              );
            })}
            {!usingSearch && !state.seeAll && (
              state.page.items.length > SIDE_CHAT_RECENT_CONVERSATION_COUNT || state.page.nextCursor
            ) && (
              <button
                type="button"
                className="web-chat-popup-see-all"
                onClick={() => updateSourceState(source, (current) => ({ ...current, seeAll: true }))}
              >
                {ui('seeAll')}
              </button>
            )}
            {!usingSearch && state.seeAll && state.page.nextCursor && (
              <button
                type="button"
                className="conversation-history-load-more"
                onClick={() => void loadMore(source)}
                disabled={state.loadingMore}
              >
                {state.loadingMore ? t('loadingMoreConversations') : t('loadMoreConversations')}
              </button>
            )}
            {state.seeAll && state.loadMoreError && (
              <FailurePanel
                source={source}
                failure={state.loadMoreError}
                title={ui('couldNotLoadMoreConversations')}
                productName={definition.productName}
                loginUrl={webConversationLoginUrl(source)}
                retryLabel="Retry"
                onRetry={() => void loadMore(source)}
                onOpenLogin={onOpenLogin}
                onReconnect={source === 'grok-web' ? reconnectGrokTransport : undefined}
              />
            )}
          </>
        )}
      </div>

      {view && (
        <>
          {claimedByMain && (
            <div className="web-chat-popup-send-error" role="status">
              This conversation is already open in the main chat.
            </div>
          )}
          {blockedByMainRecovery && !claimedByMain && (
            <div className="web-chat-popup-send-error" role="status">
              This conversation has an unconfirmed message. Open it as a full chat to reconcile before sending again.
            </div>
          )}
          {state.sendError && (
            <FailurePanel
              source={source}
              failure={state.sendError}
              title={ui('messageNotConfirmed')}
              productName={definition.productName}
              loginUrl={webConversationLoginUrl(source)}
              retryLabel="Reload conversation"
              onRetry={() => void readConversation(source, view.summary, { focusDialog: true })}
              onOpenLogin={onOpenLogin}
              onReconnect={source === 'grok-web' ? reconnectGrokTransport : undefined}
              onUseDraft={state.pendingSend ? () => resolvePendingSend('restore') : undefined}
              onMarkAccepted={state.pendingSend ? () => resolvePendingSend('accepted') : undefined}
            />
          )}
          <form className="web-chat-popup-composer" onSubmit={submit}>
            <button
              type="button"
              className="web-chat-popup-composer-tool"
              onClick={expandConversation}
              disabled={mainChatBusy || state.sending || !view.detail || !!view.error || !!state.sendError || claimedByMain}
              title={ui('openAsFullChat')}
              aria-label={ui('openAsFullChat')}
            >
              <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <input
              ref={composerRef}
              type="text"
              value={state.draft}
              onChange={(event) => updateSourceState(source, (current) => ({
                ...current,
                draft: event.target.value,
              }))}
              placeholder={ui('messageValue', { value: definition.productName })}
              disabled={composerDisabled}
              aria-label={ui('messageValue', { value: definition.productName })}
              autoComplete="off"
            />
            <SideChatVoiceButton
              disabled={composerDisabled}
              onTranscript={(text) => updateSourceState(source, (current) => ({
                ...current,
                draft: [current.draft, text].filter(Boolean).join(current.draft.trim() ? ' ' : ''),
              }))}
            />
            <button
              type="submit"
              disabled={composerDisabled || !state.draft.trim()}
              aria-label={ui('sendMessageToValue', { value: definition.productName })}
              title={ui('send')}
            >
              <Send size={15} strokeWidth={2.3} aria-hidden="true" />
            </button>
          </form>
        </>
      )}
    </div>
  );
}

/** A compact recorder/transcriber shared by every floating side-chat composer. */
export function SideChatVoiceButton({ disabled, onTranscript }: { disabled: boolean; onTranscript: (text: string) => void }) {
  const ui = useTranslations('interfaceLabels');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const [state, setState] = useState<'idle' | 'requesting' | 'recording' | 'transcribing'>('idle');

  const release = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
  };

  useEffect(() => () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.stop();
    }
    release();
  }, []);

  const transcribe = async (blob: Blob) => {
    setState('transcribing');
    try {
      const text = await transcribeRecording(blob, Date.now() - startedAtRef.current);
      if (text) onTranscript(text);
    } finally {
      release();
      setState('idle');
    }
  };

  const stop = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      if (!blob.size) {
        release();
        setState('idle');
        return;
      }
      void transcribe(blob).catch(() => setState('idle'));
    };
    recorder.stop();
  };

  const start = async () => {
    setState('requesting');
    try {
      const nativeApi = window as typeof window & { claudeSessions?: { ensureMicrophone?: () => Promise<string> } };
      const permission = await nativeApi.claudeSessions?.ensureMicrophone?.();
      if (permission && permission !== 'granted' && permission !== 'not-determined') throw new Error('Microphone permission denied');
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw new Error('Voice recording is not supported in this browser.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = 'audio/webm;codecs=opus';
      const recorder = new MediaRecorder(stream, MediaRecorder.isTypeSupported(preferred) ? { mimeType: preferred } : undefined);
      chunksRef.current = [];
      streamRef.current = stream;
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onerror = () => { release(); setState('idle'); };
      startedAtRef.current = Date.now();
      recorder.start();
      setState('recording');
    } catch {
      release();
      setState('idle');
    }
  };

  return (
    <button
      type="button"
      className={`web-chat-popup-composer-tool${state === 'recording' ? ' active' : ''}`}
      onClick={() => state === 'recording' ? stop() : void start()}
      disabled={disabled || state === 'requesting' || state === 'transcribing'}
      title={state === 'recording' ? ui('finishVoiceInput') : state === 'transcribing' ? ui('transcribingVoiceInput') : ui('startVoiceInput')}
      aria-label={state === 'recording' ? ui('finishVoiceInput') : ui('startVoiceInput')}
      aria-pressed={state === 'recording'}
    >
      {state === 'recording'
        ? <Square size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" />
        : <Mic size={16} strokeWidth={2.2} aria-hidden="true" />}
    </button>
  );
}

function FailurePanel({
  source,
  failure,
  title,
  productName,
  loginUrl,
  retryLabel,
  onRetry,
  onOpenLogin,
  onReconnect,
  onUseDraft,
  onMarkAccepted,
}: {
  source: WebConversationSource;
  failure: RequestFailure;
  title: string;
  productName: string;
  loginUrl: string;
  retryLabel: string;
  onRetry: () => void;
  onOpenLogin: (url: string) => Promise<void>;
  onReconnect?: () => Promise<void> | void;
  onUseDraft?: () => void;
  onMarkAccepted?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const [actionError, setActionError] = useState<string | null>(null);
  const web = useTranslations('webConversations');
  const primaryAction = grokFailurePrimaryAction(web, ui('reconnect'), source, failure, productName, loginUrl, onReconnect, onOpenLogin);

  useEffect(() => setActionError(null), [failure.actionUrl, failure.code, failure.message]);

  return (
    <div className="fixable-error compact" role="alert">
      <div className="fixable-error-copy">
        <div className="fixable-error-title">{title}</div>
        <div className="fixable-error-message">{failure.message}</div>
        {failure.code && <div className="fixable-error-meta">{failure.code}</div>}
        {actionError && <div className="fixable-error-failure">{actionError}</div>}
      </div>
      <div className="fixable-error-actions">
        {primaryAction && (
          <button
            type="button"
            className="fixable-error-primary"
            onClick={() => {
              setActionError(null);
              void primaryAction.run().catch((value) => {
                setActionError(value instanceof Error ? value.message : primaryAction.errorMessage);
              });
            }}
          >
            {primaryAction.icon === 'reconnect'
              ? <RefreshCw size={13} strokeWidth={2.3} aria-hidden="true" />
              : <ExternalLink size={13} strokeWidth={2.3} aria-hidden="true" />}
            {primaryAction.label}
          </button>
        )}
        <button
          type="button"
          className="fixable-error-secondary"
          onClick={() => {
            setActionError(null);
            onRetry();
          }}
        >
          <RefreshCw size={13} strokeWidth={2.3} aria-hidden="true" />
          {retryLabel}
        </button>
        {onUseDraft && (
          <button type="button" className="fixable-error-secondary" onClick={onUseDraft}>
            {ui('useDraft')}
          </button>
        )}
        {onMarkAccepted && (
          <button type="button" className="fixable-error-secondary" onClick={onMarkAccepted}>
            {ui('markSent')}
          </button>
        )}
      </div>
    </div>
  );
}

function useElapsedSeconds(startedAt: number | null): number {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!startedAt) {
      setElapsedSeconds(0);
      return;
    }
    const update = () => setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    let cancelled = false;
    let timer = 0;
    const tick = () => {
      if (cancelled) return;
      update();
      timer = window.setTimeout(tick, 1000);
    };
    timer = window.setTimeout(tick, 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [startedAt]);

  return elapsedSeconds;
}

async function requestGrokControl<T>(
  action: 'auth-status' | 'warm' | 'reconnect',
  fallback: string,
): Promise<T> {
  const response = await fetch(GROK_CONTROL_ROUTE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || isErrorPayload(payload)) {
    throw failureAsError(responseFailure(payload, response.status, fallback));
  }
  return payload as T;
}

async function runWithGrokNotReadyRetry<T>(
  target: WebConversationSource,
  request: ReturnType<typeof beginTimedRequest>,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (value) {
    if (target !== 'grok-web') throw value;
    const failure = toRequestFailure(value, 'Grok request failed.');
    if (failure.code !== GROK_WEB_NOT_READY_CODE || !request.isCurrent()) throw value;
    await abortableDelay(GROK_NOT_READY_RETRY_DELAY_MS, request.controller.signal);
    return run();
  }
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function grokLoginRequiredFailure(): RequestFailure {
  return {
    message: 'Your Grok session has expired. Sign in to grok.com in Cortex Browser, then retry.',
    code: 'GROK_WEB_LOGIN_REQUIRED',
    actionUrl: 'https://grok.com/',
  };
}

function isSessionRecoveryFailure(failure: RequestFailure | null | undefined): boolean {
  if (!failure?.code) return false;
  return failure.code === 'GROK_WEB_LOGIN_REQUIRED' || failure.code === 'GROK_WEB_ANTIBOT';
}

function grokFailurePrimaryAction(
  web: ReturnType<typeof useTranslations<'webConversations'>>,
  reconnectLabel: string,
  source: WebConversationSource,
  failure: RequestFailure,
  productName: string,
  loginUrl: string,
  onReconnect: (() => Promise<void> | void) | undefined,
  onOpenLogin: (url: string) => Promise<void>,
): {
  label: string;
  icon: 'external' | 'reconnect';
  errorMessage: string;
  run: () => Promise<void>;
} | null {
  if (source !== 'grok-web') {
    if (!failure.actionUrl && failure.code?.endsWith('_LOGIN_REQUIRED') !== true) return null;
    return {
      label: web('openProduct', { productName }),
      icon: 'external',
      errorMessage: web('couldNotOpenProduct', { productName }),
      run: () => onOpenLogin(failure.actionUrl || loginUrl),
    };
  }
  if (failure.code === 'GROK_WEB_LOGIN_REQUIRED') {
    return {
      label: web('signInGrok'),
      icon: 'external',
      errorMessage: web('couldNotOpenProduct', { productName: 'Grok.com' }),
      run: () => onOpenLogin(failure.actionUrl || loginUrl),
    };
  }
  if (failure.code === 'GROK_WEB_ANTIBOT') {
    return {
      label: web('openProduct', { productName: 'Grok.com' }),
      icon: 'external',
      errorMessage: web('couldNotOpenProduct', { productName: 'Grok.com' }),
      run: () => onOpenLogin(failure.actionUrl || loginUrl),
    };
  }
  if (!onReconnect || failure.code === GROK_WEB_NOT_READY_CODE || !isReconnectableGrokFailure(failure)) {
    return null;
  }
  return {
    label: reconnectLabel,
    icon: 'reconnect',
    errorMessage: web('couldNotReconnect'),
    run: async () => { await onReconnect(); },
  };
}

function isReconnectableGrokFailure(failure: RequestFailure): boolean {
  return failure.code === 'WEB_HISTORY_NETWORK_ERROR'
    || failure.code === 'WEB_HISTORY_TIMEOUT'
    || failure.code === 'WEB_HISTORY_UPSTREAM_ERROR';
}

function beginTimedRequest(slot: RequestSlot) {
  slot.controller?.abort();
  const controller = new AbortController();
  const sequence = ++slot.sequence;
  slot.controller = controller;
  let didTimeOut = false;
  const timeout = window.setTimeout(() => {
    didTimeOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  return {
    controller,
    timedOut: () => didTimeOut,
    isCurrent: () => slot.sequence === sequence,
    finish: () => {
      window.clearTimeout(timeout);
      if (slot.sequence === sequence && slot.controller === controller) slot.controller = null;
    },
  };
}

function cancelRequest(slot: RequestSlot): void {
  slot.sequence += 1;
  slot.controller?.abort();
  slot.controller = null;
}

async function readJsonResponse<T>(
  response: Response,
  guard: (value: unknown) => value is T,
  fallback: string,
): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok || isErrorPayload(payload)) {
    throw failureAsError(responseFailure(payload, response.status, fallback));
  }
  if (!guard(payload)) {
    throw failureAsError({
      message: `Unexpected response while ${fallback.toLowerCase()}.`,
      code: WEB_HISTORY_PROTOCOL_CHANGED_CODE,
    });
  }
  return payload;
}

async function readCanonicalConversation(
  response: Response,
  productName: string,
): Promise<WebConversationDetail> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw failureAsError(responseFailure(payload, response.status, `Could not send the message to ${productName}`));
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw failureAsError({ message: `${productName} returned an empty response.`, code: WEB_HISTORY_PROTOCOL_CHANGED_CODE });
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let conversation: WebConversationDetail | null = null;
  const consume = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let event: unknown;
    try {
      event = JSON.parse(trimmed);
    } catch {
      throw failureAsError({
        message: `${productName} returned an unexpected streaming response.`,
        code: WEB_HISTORY_PROTOCOL_CHANGED_CODE,
      });
    }
    const eventFailure = errorEventFailure(event);
    if (eventFailure) throw failureAsError(eventFailure);
    if (isDoneEvent(event)) {
      if (!isWebConversationDetail(event.conversation)) {
        throw failureAsError({
          message: `${productName} returned an unexpected conversation.`,
          code: WEB_HISTORY_PROTOCOL_CHANGED_CODE,
        });
      }
      conversation = event.conversation;
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      consume(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
    }
  }
  buffer += decoder.decode();
  consume(buffer);
  if (!conversation) {
    throw failureAsError({
      message: `${productName} did not confirm the updated conversation.`,
      code: WEB_HISTORY_PROTOCOL_CHANGED_CODE,
    });
  }
  return conversation;
}

function isWebConversationPage(value: unknown): value is WebConversationPage {
  if (!value || typeof value !== 'object') return false;
  const page = value as Partial<WebConversationPage>;
  return Array.isArray(page.items)
    && page.items.every(isWebConversationSummary)
    && Number.isSafeInteger(page.total)
    && Number(page.total) >= 0
    && Number.isSafeInteger(page.limit)
    && Number(page.limit) > 0
    && (page.nextCursor === null || typeof page.nextCursor === 'string');
}

function isWebConversationSummary(value: unknown): value is WebConversationSummary {
  if (!value || typeof value !== 'object') return false;
  const summary = value as Partial<WebConversationSummary>;
  return typeof summary.id === 'string'
    && !!summary.id
    && typeof summary.name === 'string';
}

function isWebConversationDetail(value: unknown): value is WebConversationDetail {
  if (!value || typeof value !== 'object') return false;
  const detail = value as Partial<WebConversationDetail>;
  return (detail.title === null || typeof detail.title === 'string')
    && Array.isArray(detail.messages)
    && detail.messages.every((message) => !!message
      && (message.role === 'user' || message.role === 'assistant')
      && typeof message.text === 'string')
    && (detail.warnings === undefined
      || (Array.isArray(detail.warnings) && detail.warnings.every((warning) => typeof warning === 'string')));
}

function isErrorPayload(value: unknown): value is { error: string; code?: string; actionUrl?: string } {
  return !!value
    && typeof value === 'object'
    && typeof (value as { error?: unknown }).error === 'string';
}

function errorEventFailure(value: unknown): RequestFailure | null {
  if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'error') return null;
  const event = value as { message?: unknown; error?: unknown; code?: unknown; actionUrl?: unknown };
  const message = typeof event.message === 'string'
    ? event.message
    : typeof event.error === 'string'
      ? event.error
      : '';
  if (!message) return null;
  return {
    message,
    code: typeof event.code === 'string' ? event.code : undefined,
    actionUrl: typeof event.actionUrl === 'string' ? event.actionUrl : undefined,
  };
}

function isDoneEvent(value: unknown): value is { type: 'done'; conversation: unknown } {
  return !!value
    && typeof value === 'object'
    && (value as { type?: unknown }).type === 'done'
    && 'conversation' in value;
}

function responseFailure(payload: unknown, status: number, fallback: string): RequestFailure {
  if (isErrorPayload(payload)) {
    return {
      message: payload.error,
      code: typeof payload.code === 'string' ? payload.code : undefined,
      actionUrl: typeof payload.actionUrl === 'string' ? payload.actionUrl : undefined,
    };
  }
  return { message: `${fallback} (${status}).` };
}

function toRequestFailure(value: unknown, fallback: string): RequestFailure {
  if (value && typeof value === 'object') {
    const candidate = value as { message?: unknown; error?: unknown; code?: unknown; actionUrl?: unknown };
    return {
      message: typeof candidate.message === 'string'
        ? candidate.message
        : typeof candidate.error === 'string'
          ? candidate.error
          : fallback,
      code: typeof candidate.code === 'string' ? candidate.code : undefined,
      actionUrl: typeof candidate.actionUrl === 'string' ? candidate.actionUrl : undefined,
    };
  }
  return { message: typeof value === 'string' ? value : fallback };
}

function failureAsError(failure: RequestFailure): Error & Omit<RequestFailure, 'message'> {
  return Object.assign(new Error(failure.message), {
    code: failure.code,
    actionUrl: failure.actionUrl,
  });
}

function mergeConversationPages(
  current: WebConversationSummary[],
  incoming: WebConversationSummary[],
): WebConversationSummary[] {
  const seen = new Set(current.map((conversation) => conversation.id));
  const merged = [...current];
  for (const conversation of incoming) {
    if (seen.has(conversation.id)) continue;
    seen.add(conversation.id);
    merged.push(conversation);
  }
  return merged;
}

function withDetailTitle(
  summary: WebConversationSummary,
  detail: WebConversationDetail,
): WebConversationSummary {
  const title = detail.title?.trim();
  return title ? { ...summary, name: title } : summary;
}

function updatePageSummary(
  page: WebConversationPage | null,
  summary: WebConversationSummary,
): WebConversationPage | null {
  if (!page) return page;
  return {
    ...page,
    items: page.items.map((item) => item.id === summary.id ? summary : item),
  };
}

export default WebConversationPopup;

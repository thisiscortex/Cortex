'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { supportsServerChatLock, type UiConversationSource } from '@/lib/ui-conversation-sources';
import { GROK_WEB_LOGIN_REQUIRED_CODE } from '@/lib/web-conversation-types';
import { openClaudeDesktopAction, openExternalUrl } from '@/lib/browser-actions';
import { timeAgo } from '../format';
import type { OpenChat } from '../session-workspace/types';
import LockedChatsGroup from './locked/LockedChatsGroup';
import LockedChatsLayer from './locked/LockedChatsLayer';
import { useLockedChats } from './locked/useLockedChats';

interface ChatSummary {
  id: string;
  name: string;
  updatedAt?: string;
}

const LIST_LIMIT = 50;
// Matches ClaudePopup's main-view reload cadence for a Claude.ai conversation.
const CLAUDE_RELOAD_MS = 10000;

const LIST_URL: Record<UiConversationSource, string> = {
  claude: '/api/claude/conversations',
  chatgpt: `/api/codex/conversations?offset=0&limit=${LIST_LIMIT}`,
  gemini: `/api/gemini/conversations?limit=${LIST_LIMIT}`,
  'grok-web': `/api/grok/conversations?limit=${LIST_LIMIT}`,
};

const PRODUCT_NAME: Record<UiConversationSource, string> = {
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  'grok-web': 'Grok',
};

// The app a missing-install/sign-in error points at (ChatGPT history is read
// through the Codex sign-in).
const APP_NAME: Record<UiConversationSource, string> = {
  claude: 'Claude',
  chatgpt: 'Codex',
  gemini: 'Gemini',
  'grok-web': 'Grok',
};

const ERROR_ACTION_STYLE = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '5px 12px',
  borderRadius: 999,
  border: '1px solid currentColor',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
  whiteSpace: 'nowrap',
  cursor: 'pointer',
} as const;

interface ListError {
  source: UiConversationSource;
  message: string;
  /** Server-suggested fix: download the app, or open an installed one. */
  actionUrl?: string;
  actionKind?: string;
  code?: string;
}

class ListRequestError extends Error {
  constructor(message: string, readonly actionUrl?: string, readonly actionKind?: string, readonly code?: string) {
    super(message);
  }
}

// Claude.ai returns a bare array; the other sources return a page with `items`.
function readSummaries(data: unknown): ChatSummary[] | null {
  const raw = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)
      ? (data as { items: unknown[] }).items
      : null;
  if (!raw) return null;
  return raw.filter((item): item is ChatSummary => (
    !!item && typeof item === 'object'
    && typeof (item as ChatSummary).id === 'string'
    && typeof (item as ChatSummary).name === 'string'
  ));
}

/** Sidebar "Chat" tab: the web chat history (Claude.ai, ChatGPT, Gemini, Grok)
 *  bound to the current provider. Claude.ai and ChatGPT conversations open in
 *  the main chat view directly; Gemini and Grok need their browser-bridge
 *  detail fetch, so they open through the side-chat popup instead. */
export default function ChatPanel({
  active,
  source,
  activeKey,
  openChat,
  onOpenWebConversation,
  onGrokLogin,
}: {
  active: boolean;
  source: UiConversationSource;
  activeKey: string | null;
  openChat: OpenChat;
  onGrokLogin: () => Promise<void>;
  onOpenWebConversation: (source: UiConversationSource, id: string, name: string) => void;
}) {
  const t = useTranslations('webConversations');
  const [loaded, setLoaded] = useState<{ source: UiConversationSource; items: ChatSummary[]; nextOffset: number | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [error, setError] = useState<ListError | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const items = loaded?.source === source ? loaded.items : null;
  const currentError = error?.source === source ? error : null;

  useEffect(() => {
    if (!active || items !== null || currentError) return;
    const controller = new AbortController();
    fetch(LIST_URL[source], { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        const message = data && typeof data.error === 'string' ? data.error : null;
        if (!response.ok || message) {
          throw new ListRequestError(
            message || t('failedToLoadConversationsFallback', { productName: PRODUCT_NAME[source] }),
            typeof data?.actionUrl === 'string' ? data.actionUrl : undefined,
            typeof data?.actionKind === 'string' ? data.actionKind : undefined,
            typeof data?.code === 'string' ? data.code : undefined,
          );
        }
        const summaries = readSummaries(data);
        if (!summaries) throw new Error(t('failedToLoadConversationsFallback', { productName: PRODUCT_NAME[source] }));
        const nextOffset = source === 'chatgpt' && Number.isSafeInteger(data?.nextOffset) && data.nextOffset >= 0 ? data.nextOffset : null;
        setLoaded({ source, items: summaries, nextOffset });
      })
      .catch((value: unknown) => {
        if (controller.signal.aborted) return;
        setError({
          source,
          message: value instanceof Error ? value.message : String(value),
          ...(value instanceof ListRequestError ? { actionUrl: value.actionUrl, actionKind: value.actionKind, code: value.code } : {}),
        });
      });
    return () => controller.abort();
  }, [active, source, items, currentError, reloadToken, t]);

  const retry = () => {
    setLoaded(null);
    setError(null);
    setReloadToken((token) => token + 1);
  };

  // Only ChatGPT's list is paged (the other sources return one page).
  const loadMore = async () => {
    if (!loaded || loaded.source !== 'chatgpt' || loaded.nextOffset === null || loadingMore) return;
    const { nextOffset } = loaded;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const response = await fetch(`/api/codex/conversations?offset=${nextOffset}&limit=${LIST_LIMIT}`);
      const data = await response.json().catch(() => null);
      const more = response.ok ? readSummaries(data) : null;
      if (!more) throw new Error('load more failed');
      const next = Number.isSafeInteger(data?.nextOffset) && data.nextOffset >= 0 ? data.nextOffset : null;
      setLoaded((current) => {
        if (!current || current.source !== 'chatgpt') return current;
        const seen = new Set(current.items.map((item) => item.id));
        return { ...current, items: [...current.items, ...more.filter((item) => !seen.has(item.id))], nextOffset: next };
      });
    } catch {
      setLoadMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  };

  const lock = useLockedChats({ enabled: supportsServerChatLock(source), onChanged: retry });

  const open = (conversation: ChatSummary) => {
    if (source === 'claude' || source === 'chatgpt') {
      const url = source === 'claude'
        ? `/api/claude/conversation/${conversation.id}`
        : `/api/codex/conversation/${conversation.id}`;
      openChat(`${source}:${conversation.id}`, {
        title: conversation.name,
        meta: conversation.id,
        source,
        url,
        sendUrl: url,
        ...(source === 'claude' ? { reload: true, reloadMs: CLAUDE_RELOAD_MS } : {}),
      });
      return;
    }
    onOpenWebConversation(source, conversation.id, conversation.name);
  };

  if (currentError) {
    const { actionUrl, actionKind } = currentError;
    const needsGrokLogin = source === 'grok-web' && currentError.code === GROK_WEB_LOGIN_REQUIRED_CODE;
    const needsGrokVerification = source === 'grok-web' && currentError.code === 'GROK_WEB_ANTIBOT';
    const useGrokBrowser = needsGrokLogin || needsGrokVerification;
    const message = needsGrokLogin ? t('grokHistorySignIn')
      : needsGrokVerification ? t('grokHistoryVerify') : currentError.message;
    const openAction = () => {
      if (useGrokBrowser) {
        void onGrokLogin().catch(() => {
          setError((previous) => previous === currentError
            ? { source, message: t('couldNotOpenProduct', { productName: APP_NAME[source] }) }
            : previous);
        });
        return;
      }
      if (!actionUrl) return;
      // Claude's action may open the installed desktop app rather than a URL.
      void (source === 'claude' ? openClaudeDesktopAction({ actionKind, actionUrl }) : openExternalUrl(actionUrl));
    };
    return (
      <div className="loading" style={{ color: useGrokBrowser ? 'var(--cortex-text-muted)' : '#f87171' }}>
        <div>{message}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginTop: 10 }}>
          {(useGrokBrowser || actionUrl) && (
            <button type="button" onClick={openAction} style={{ ...ERROR_ACTION_STYLE, background: '#34d399', border: '1px solid #34d399', color: '#04130d' }}>
              <ExternalLink size={13} strokeWidth={2.3} aria-hidden="true" />
              {needsGrokLogin ? t('signInGrok') : t(actionKind === 'download' ? 'downloadProduct' : 'openProduct', { productName: APP_NAME[source] })}
            </button>
          )}
          <button type="button" onClick={retry} style={ERROR_ACTION_STYLE}>
            <RefreshCw size={13} strokeWidth={2.3} aria-hidden="true" />
            {t('retry')}
          </button>
        </div>
      </div>
    );
  }
  if (items === null) return <div className="loading">{t('loadingChats', { productName: PRODUCT_NAME[source] })}</div>;
  if (!items.length) {
    return (
      <>
        <LockedChatsGroup controller={lock} onOpen={(chat) => open(chat as ChatSummary)} activeId={activeKey?.startsWith('chatgpt:') ? activeKey.slice(8) : null} />
        <LockedChatsLayer controller={lock} />
        <div className="loading">{t('noChats', { productName: PRODUCT_NAME[source] })}</div>
      </>
    );
  }

  return (
    <>
      <LockedChatsGroup controller={lock} onOpen={(chat) => open(chat as ChatSummary)} activeId={activeKey?.startsWith('chatgpt:') ? activeKey.slice(8) : null} />
      {items.map((conversation) => {
        const key = `${source}:${conversation.id}`;
        return (
          <div
            key={conversation.id}
            className={`conv-item${activeKey === key ? ' active' : ''}`}
            onClick={() => open(conversation)}
            onContextMenu={lock.rowMenuHandler({ id: conversation.id, name: conversation.name || t('untitledChat') })}
          >
            <div className="conv-title">{conversation.name || t('untitledChat')}</div>
            <div className="conv-preview">{timeAgo(conversation.updatedAt)}</div>
          </div>
        );
      })}
      {loaded?.nextOffset != null && (
        <button type="button" className="conversation-history-load-more" onClick={loadMore} disabled={loadingMore}>
          {t(loadingMore ? 'loadingMore' : loadMoreFailed ? 'loadMoreRetry' : 'loadMore')}
        </button>
      )}
      <LockedChatsLayer controller={lock} />
    </>
  );
}

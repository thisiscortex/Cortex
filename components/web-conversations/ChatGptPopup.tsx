'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import useMessageReveal from '../message-reveal/useMessageReveal';
import { revealRecentlyActive } from '@/lib/message-reveal';
import { ChatBody, ThinkingBubble } from '../ChatView';
import { bridgeLocalPreview, localPreviewMessage, sentAttachmentMessage } from '../chat/sentAttachments';
import { ConversationSearchField } from '../ConversationSearchResults';
import ConversationSearchResults from '../ConversationSearchResults';
import { SideChatVoiceButton } from '../WebConversationPopup';
import { timeAgo } from '../format';
import useConversationSearch from '../useConversationSearch';
import { createReveal } from '@/lib/chat-reveal';
import { SIDE_CHAT_RECENT_CONVERSATION_COUNT } from '@/lib/conversation-search-types';
import { ChatMessage, ClaudeConversationSummary, CodexConversationSummary } from '@/lib/types';
import { supportsServerChatLock, UiConversationSource } from '@/lib/ui-conversation-sources';
import { ChevronDown, ChevronLeft, ExternalLink, Flame, Plus, RefreshCw, Send, Square } from 'lucide-react';
import type { CodexUploadedFile, OpenChat, OpenDraftChat, RequestedSideChatConversation } from '../session-workspace/types';
import { isCodexCliLoginRequired } from '../session-workspace/providerHelpers';
import { appendOrUpdateAssistant, promptDisplayTitle, readNdjson, uploadCodexPopupFiles } from '../session-workspace/webConversationHelpers';
import { ContinueInCliButton } from '../session-workspace/ContinueInCliButton';
import { withLockedChatPin } from '@/lib/locked-chats-session';
import LockedChatsGroup from './locked/LockedChatsGroup';
import LockedChatsLayer from './locked/LockedChatsLayer';
import { useLockedChats } from './locked/useLockedChats';
import { conversationImportKey, type ContinuationProvider, type ConversationImportOperation } from '../session-workspace/conversationImport';
import ChatGptTranscript from './ChatGptTranscript';
import { attachChatGptInlineReply, readChatGptInlineReply } from './chatGptInlineWidgets';
import SideChatResizeHandle from './SideChatResizeHandle';

interface CodexConversationPage {
  items: CodexConversationSummary[];
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
}

function isCodexConversationPage(value: any): value is CodexConversationPage {
  return !!value
    && Array.isArray(value.items)
    && Number.isSafeInteger(value.total)
    && value.total >= 0
    && Number.isSafeInteger(value.offset)
    && value.offset >= 0
    && Number.isSafeInteger(value.limit)
    && value.limit > 0
    && (value.nextOffset === null || (Number.isSafeInteger(value.nextOffset) && value.nextOffset >= 0));
}

function mergeCodexConversationPages(
  current: CodexConversationSummary[],
  incoming: CodexConversationSummary[],
): CodexConversationSummary[] {
  const seen = new Set(current.map((conversation) => conversation.id));
  return [
    ...current,
    ...incoming.filter((conversation) => {
      if (!conversation?.id || seen.has(conversation.id)) return false;
      seen.add(conversation.id);
      return true;
    }),
  ];
}

const CODEX_WEB_CONVERSATIONS_TIMEOUT_MS = 30_000;
const CODEX_WEB_CONVERSATIONS_PAGE_SIZE = 50;

// Module-level cache for each popup's "Recent chats" list — outside React
// state so it survives a full remount. The side-chat selector keeps these
// popups mounted across provider changes and ordinary minimize/reopen cycles,
// but a remount during app navigation would otherwise force a full refetch.
let cachedCodexConversations: CodexConversationSummary[] | null = null;
let cachedCodexNextOffset: number | null = null;
let cachedClaudeConversations: ClaudeConversationSummary[] | null = null;

export default function ChatGptPopup({
  open,
  requestedConversation,
  activeKey,
  mainChatBusy,
  openChat,
  openDraftChat,
  onClose,
  onToggleUsage,
  conversationImports,
  onSetImportOpen,
  onSetImportProvider,
  onChooseImportFolder,
  onRunImport,
  onOpenImportDraft,
  onViewConversationChange,
  onOpenInternalBrowser,
  anchorRef,
}: {
  open: boolean;
  requestedConversation?: RequestedSideChatConversation | null;
  activeKey: string | null;
  mainChatBusy: boolean;
  openChat: OpenChat;
  openDraftChat: OpenDraftChat;
  onClose: () => void;
  onToggleUsage: () => void;
  conversationImports: Record<string, ConversationImportOperation>;
  onSetImportOpen: (source: UiConversationSource, conversationId: string, open: boolean) => void;
  onSetImportProvider: (source: UiConversationSource, conversationId: string, provider: ContinuationProvider) => void;
  onChooseImportFolder: (source: UiConversationSource, conversationId: string) => void | Promise<void>;
  onRunImport: (source: UiConversationSource, conversationId: string) => void | Promise<void>;
  onOpenImportDraft: (operation: ConversationImportOperation) => void;
  onViewConversationChange: (conversationId: string | null) => void;
  onOpenInternalBrowser: (url: string) => void | Promise<void>;
  anchorRef: RefObject<HTMLButtonElement | null>;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('webConversations');
  const [conversations, setConversations] = useState<CodexConversationSummary[] | null>(() => cachedCodexConversations);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(() => cachedCodexNextOffset);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [seeAll, setSeeAll] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [draftText, setDraftText] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // True once the active reply's reveal animation has actually started
  // writing text — mirrors the main chat view's streamingReply/hideThinkingBubble
  // split so the floating ThinkingBubble hands off to the in-row typing dots.
  const [streamingReply, setStreamingReply] = useState(false);
  // Non-null while a conversation's transcript is shown inside the popup;
  // null shows the "New chat" home view (recent chats + new-chat composer).
  const [view, setView] = useState<{ id: string; title: string } | null>(null);
  const [viewMessages, setViewMessages] = useState<ChatMessage[] | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  // Bumped on every view change so late transcript fetches and in-flight
  // streamed replies can't write into a different conversation's view.
  const viewRequestRef = useRef(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousOpenRef = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Aborts the in-flight send (create or streamed reply) when the user hits
  // Stop; the matching reveal is cancelled alongside it so the animation
  // settles on whatever text already arrived instead of spinning forever.
  const sendAbortRef = useRef<AbortController | null>(null);
  const activeRevealRef = useRef<{ cancel: () => void } | null>(null);

  // Keep the module-level cache in sync so a later remount (e.g. switching
  // provider tabs away and back) can rehydrate instantly instead of refetching.
  useEffect(() => { cachedCodexConversations = conversations; }, [conversations]);
  useEffect(() => { cachedCodexNextOffset = nextOffset; }, [nextOffset]);

  useEffect(() => {
    if (!open || conversations !== null || error) return;
    let cancelled = false;
    let timedOut = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CODEX_WEB_CONVERSATIONS_TIMEOUT_MS);

    fetch(`/api/codex/conversations?offset=0&limit=${CODEX_WEB_CONVERSATIONS_PAGE_SIZE}`, { signal: controller.signal })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
          throw new Error(
            typeof data.error === 'string'
              ? data.error
              : `Failed to load ChatGPT conversations (${r.status})`,
          );
        }
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        if (data.error) {
          setError({ message: data.error, code: typeof data.code === 'string' ? data.code : undefined });
          return;
        }
        if (!isCodexConversationPage(data)) {
          setError({ message: 'Unexpected ChatGPT conversations response.' });
          return;
        }
        setConversations(data.items);
        setNextOffset(data.nextOffset);
      })
      .catch((e) => {
        if (cancelled) return;
        if (timedOut) {
          setError({
            message: t('timedOutLoadingConversations', { productName: 'ChatGPT' }),
          });
          return;
        }
        setError({ message: e?.message || t('failedToLoadConversationsFallback', { productName: 'ChatGPT' }) });
      })
      .finally(() => window.clearTimeout(timeout));

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [open, conversations, error, t]);

  // Surface a just-created conversation immediately, ahead of the next poll.
  const prependConversation = useCallback((conversation: CodexConversationSummary) => {
    setConversations((prev) => [
      conversation,
      ...(prev ?? []).filter((c) => c.id !== conversation.id),
    ]);
  }, []);
  const retry = useCallback(() => {
    setConversations(null);
    setError(null);
    setNextOffset(null);
    setLoadMoreError(null);
  }, []);
  const lock = useLockedChats({ enabled: supportsServerChatLock('chatgpt'), onChanged: retry });
  const loadMore = useCallback(async () => {
    if (nextOffset === null || loadingMore) return;
    const offset = nextOffset;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const res = await fetch(
        `/api/codex/conversations?offset=${offset}&limit=${CODEX_WEB_CONVERSATIONS_PAGE_SIZE}`,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : `Failed to load more ChatGPT conversations (${res.status})`,
        );
      }
      if (!isCodexConversationPage(data)) throw new Error('Unexpected ChatGPT conversations response.');
      setConversations((current) => mergeCodexConversationPages(current || [], data.items));
      setNextOffset(data.nextOffset);
    } catch (value) {
      setLoadMoreError(value instanceof Error ? value.message : 'Failed to load more ChatGPT conversations.');
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextOffset]);

  // Loads a conversation's transcript into the popup's own chat view.
  const openConversation = useCallback((id: string, title: string) => {
    const requestId = viewRequestRef.current + 1;
    viewRequestRef.current = requestId;
    setView({ id, title });
    setViewMessages(null);
    setViewError(null);
    setSendError(null);
    fetch(`/api/codex/conversation/${id}?inlineWidgets=1`, withLockedChatPin(`/api/codex/conversation/${id}?inlineWidgets=1`))
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (viewRequestRef.current !== requestId) return;
        if (!r.ok || data.error) {
          setViewError(typeof data.error === 'string' ? data.error : `Failed to load conversation (${r.status})`);
          return;
        }
        setViewMessages(Array.isArray(data.messages) ? data.messages : []);
        // Skip the server's generic placeholder — a brand-new conversation's
        // title is generated asynchronously, and the client's own optimistic
        // title (from the sent prompt) reads better in the meantime.
        if (typeof data.title === 'string' && data.title && data.title !== 'Untitled') {
          setView((v) => (v && v.id === id ? { ...v, title: data.title } : v));
        }
      })
      .catch((e) => {
        if (viewRequestRef.current !== requestId) return;
        setViewError(e?.message || 'Failed to load conversation.');
      });
  }, []);

  const requestedConversationNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!requestedConversation) return;
    if (requestedConversationNonceRef.current === requestedConversation.nonce) return;
    requestedConversationNonceRef.current = requestedConversation.nonce;
    openConversation(requestedConversation.id, requestedConversation.name);
  }, [openConversation, requestedConversation]);

  const backToHome = useCallback(() => {
    if (sending) return;
    viewRequestRef.current += 1;
    setView(null);
    setViewMessages(null);
    setViewError(null);
    setSendError(null);
  }, [sending]);

  // Keep the transcript pinned to the latest message while viewing/streaming.
  useEffect(() => {
    // A Global Search match is about to scroll this view to its message.
    if (revealRecentlyActive()) return;
    const el = bodyRef.current;
    if (el && view) el.scrollTop = el.scrollHeight;
  }, [view, viewMessages]);

  useMessageReveal({
    scope: view ? { kind: 'web', source: 'chatgpt', id: view.id } : null,
    rootRef: bodyRef,
    messages: viewMessages,
    onNotFound: () => {
      if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    },
  });

  useEffect(() => {
    const wasOpen = previousOpenRef.current;
    previousOpenRef.current = open;
    if (!open || wasOpen) return;
    const frame = window.requestAnimationFrame(() => dialogRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    onViewConversationChange(open && view?.id ? view.id : null);
  }, [onViewConversationChange, open, view?.id]);

  // Moves a conversation to the top of the list after a send, mirroring the
  // server's updatedAt ordering without waiting for a refetch.
  const bumpConversation = useCallback((id: string, name: string) => {
    const now = new Date().toISOString();
    setConversations((prev) => {
      const existing = (prev ?? []).find((c) => c.id === id);
      const summary: CodexConversationSummary = existing
        ? { ...existing, updatedAt: now }
        : { id, name, updatedAt: now, createdAt: now };
      return [summary, ...(prev ?? []).filter((c) => c.id !== id)];
    });
  }, []);

  // Composer submit. Home view: switch to the transcript view immediately with
  // the user's message so the popup doesn't sit on the recents list for the
  // whole creation call (ChatGPT's create endpoint blocks until the first
  // reply is ready, it isn't streamed). Conversation view: stream the reply
  // into the transcript directly (same NDJSON protocol the main chat view uses).
  const send = useCallback(async () => {
    const text = draftText.trim();
    if (!text || sending || (view && activeKey === `chatgpt:${view.id}`)) return;
    setSending(true);
    setSendError(null);
    setStreamingReply(false);
    const controller = new AbortController();
    const files = attachedFiles;
    sendAbortRef.current = controller;
    const sentAt = new Date().toISOString();
    const preview = localPreviewMessage(text, files, sentAt);
    const requestId = view === null ? viewRequestRef.current + 1 : viewRequestRef.current;
    if (view === null) {
      viewRequestRef.current = requestId;
      setDraftText('');
      setView({ id: '', title: promptDisplayTitle(text) });
      setViewError(null);
      setViewMessages([preview]);
    } else {
      setViewMessages((messages) => [...(messages ?? []), preview]);
    }
    const replacePreview = (replacement?: ChatMessage) => {
      if (viewRequestRef.current !== requestId) return;
      setViewMessages((messages) => {
        const index = messages?.indexOf(preview) ?? -1;
        if (index < 0 || !messages) return messages;
        const next = messages.slice();
        if (replacement) {
          bridgeLocalPreview(preview, replacement);
          next[index] = replacement;
        }
        else next.splice(index, 1);
        return next;
      });
    };
    try {
      if (view === null) {
        const attachments = await uploadCodexPopupFiles(files);
        const now = sentAt;
        const title = promptDisplayTitle(text);
        replacePreview(sentAttachmentMessage(text, attachments.map((file) => ({
          name: file.name,
          ...(file.isImage ? { imageUrl: `/api/codex/file/${file.fileId}` } : {}),
        })), now));

        try {
          const res = await fetch('/api/codex/conversations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: text, attachments }),
            signal: controller.signal,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.error) throw new Error(data.error || 'Could not create conversation');
          if (viewRequestRef.current !== requestId) return; // navigated away mid-creation

          const id = data.id as string;
          setAttachedFiles([]);
          prependConversation({ id, name: title, updatedAt: now, createdAt: now });
          setView({ id, title });
          if (typeof data.reply === 'string' && data.reply) {
            // ChatGPT's create call already has the full reply — reveal it with
            // the same typewriter animation a streamed send uses, rather than
            // dropping it in all at once.
            const reveal = createReveal((shown) => {
              setStreamingReply(true);
              if (viewRequestRef.current === requestId) setViewMessages((m) => appendOrUpdateAssistant(m ?? [], shown));
            });
            activeRevealRef.current = reveal;
            reveal.push(data.reply);
            await reveal.finish();
          }
          const inlineReply = await readChatGptInlineReply(id, text, controller.signal);
          if (inlineReply && viewRequestRef.current === requestId) setViewMessages(messages => attachChatGptInlineReply(messages, inlineReply));
        } catch (value) {
          if (viewRequestRef.current !== requestId) return;
          // Back to Recent chats either way — leaving the pending `{id: ''}`
          // view in place would let the next send target `/…/conversation/`
          // with an empty id (404), since this attempt never got a real one.
          viewRequestRef.current += 1;
          setView(null);
          setViewMessages(null);
          if (controller.signal.aborted) {
            // Stop: cancel the attempt outright, don't leave the message
            // sitting in the composer waiting to be resent.
            setDraftText('');
          } else {
            // A real failure — keep the message so it can be retried.
            setDraftText(text);
            setSendError(value instanceof Error ? value.message : 'Could not create conversation');
          }
        }
        return;
      }

      const { id, title } = view;
      const attachments = await uploadCodexPopupFiles(files);
      const guarded = (update: (messages: ChatMessage[]) => ChatMessage[]) => {
        if (viewRequestRef.current !== requestId) return;
        setViewMessages((m) => update(m ?? []));
      };
      replacePreview(sentAttachmentMessage(text, attachments.map((file) => ({
        name: file.name,
        ...(file.isImage ? { imageUrl: `/api/codex/file/${file.fileId}` } : {}),
      }))));
      setDraftText('');

      const res = await fetch(`/api/codex/conversation/${id}`, withLockedChatPin(`/api/codex/conversation/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, attachments }),
        signal: controller.signal,
      }));
      const reveal = createReveal((shown) => {
        setStreamingReply(true);
        guarded((m) => appendOrUpdateAssistant(m, shown));
      });
      activeRevealRef.current = reveal;
      let finalReply: string | null = null;
      await readNdjson(res, (msg) => {
        if (msg.type === 'delta' && msg.text) {
          reveal.push(msg.text);
        } else if (msg.type === 'done') {
          if (typeof msg.reply === 'string') finalReply = msg.reply;
        } else if (msg.type === 'error') {
          throw new Error(msg.error || 'Send failed');
        }
      });
      await reveal.finish();
      // Snap to the authoritative final text (deltas can carry stray sentinels).
      if (finalReply !== null) {
        const reply = finalReply;
        guarded((m) => appendOrUpdateAssistant(m, reply));
      }
      bumpConversation(id, title);
      setAttachedFiles([]);
      const inlineReply = await readChatGptInlineReply(id, text, controller.signal);
      if (inlineReply && viewRequestRef.current === requestId) setViewMessages(messages => attachChatGptInlineReply(messages, inlineReply));
    } catch (value) {
      if (view === null && viewRequestRef.current === requestId) {
        viewRequestRef.current += 1;
        setView(null);
        setViewMessages(null);
        if (!controller.signal.aborted) setDraftText(text);
      } else {
        replacePreview();
      }
      // Stop leaves whatever text had already streamed into the transcript —
      // matches the main chat view's "partially streamed reply stays" behavior.
      if (!controller.signal.aborted) {
        setSendError(value instanceof Error ? value.message : 'Send failed');
      }
    } finally {
      if (sendAbortRef.current === controller) sendAbortRef.current = null;
      activeRevealRef.current = null;
      setSending(false);
      setStreamingReply(false);
    }
  }, [activeKey, attachedFiles, bumpConversation, draftText, prependConversation, sending, view]);

  // Aborts the in-flight create/send call and freezes the reveal animation on
  // whatever text has already arrived — ChatGPT/Claude web sends have no
  // server-side interrupt endpoint, so like the main chat view, Stop here
  // only stops the local stream (the backend turn may finish generating in
  // the background, same limitation the full chat view already has).
  const stopSend = useCallback(() => {
    activeRevealRef.current?.cancel();
    sendAbortRef.current?.abort();
  }, []);

  const closeWithFocusReturn = useCallback(() => {
    onClose();
    window.requestAnimationFrame(() => anchorRef.current?.focus());
  }, [anchorRef, onClose]);

  // Full-featured new chat (attachments, browser context) still goes through
  // the draft flow in the main chat view; carry any typed text along.
  const openFullDraft = useCallback(() => {
    if (mainChatBusy || sending) return;
    const initialComposerText = draftText.trim() || undefined;
    setDraftText('');
    onClose();
    openDraftChat(
      `draft:chatgpt:${Date.now()}`,
      { title: ui('newChatGPTChat'), meta: 'Draft', source: 'chatgpt', initialComposerText },
      async (text, files) => {
        // Upload any attachments to the ChatGPT file API first, then send
        // them with the first message by file_id.
        let attachments: CodexUploadedFile[] = [];
        if (files?.length) {
          const form = new FormData();
          files.forEach((f) => form.append('files', f, f.name));
          const up = await fetch('/api/codex/upload', { method: 'POST', body: form });
          const upData = await up.json().catch(() => ({}));
          if (!up.ok || upData.error) throw new Error(upData.error || 'Upload failed');
          attachments = upData.files as CodexUploadedFile[];
        }
        const res = await fetch('/api/codex/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, attachments }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) throw new Error(data.error || 'Could not create conversation');

        const id = data.id as string;
        const now = new Date().toISOString();
        const title = promptDisplayTitle(text);
        const sentMessage = sentAttachmentMessage(text, attachments.map((file) => ({
          name: file.name,
          ...(file.isImage ? { imageUrl: `/api/codex/file/${file.fileId}` } : {}),
        })), now);
        const summary: CodexConversationSummary = {
          id,
          name: title,
          updatedAt: now,
          createdAt: now,
        };
        prependConversation(summary);
        const rich = data.reply ? await readChatGptInlineReply(id, text, AbortSignal.timeout(8000)) : undefined;
        return {
          key: `chatgpt:${id}`,
          base: {
            title: summary.name,
            meta: id,
            source: 'chatgpt',
            url: `/api/codex/conversation/${id}`,
            sendUrl: `/api/codex/conversation/${id}`,
            initialMessages: [
              sentMessage,
              ...(rich ? [rich] : data.reply
                ? [{
                  role: 'assistant' as const,
                  text: data.reply as string,
                  timestamp: new Date().toISOString(),
                }]
                : []),
            ],
          },
        };
      },
    );
  }, [ui, draftText, mainChatBusy, onClose, openDraftChat, prependConversation, sending]);

  // Hands the open conversation to the main chat view and minimizes the popup.
  const expandView = useCallback(() => {
    if (mainChatBusy || sending || !view || !view.id) return; // no id yet — conversation is still being created
    openChat(`chatgpt:${view.id}`, {
      title: view.title,
      meta: view.id,
      source: 'chatgpt',
      url: `/api/codex/conversation/${view.id}`,
      sendUrl: `/api/codex/conversation/${view.id}`,
      ...(viewMessages?.length && !viewMessages.some(message => message.webArtifact?.widgets?.length) ? { initialMessages: viewMessages } : {}),
    });
    onClose();
  }, [mainChatBusy, onClose, openChat, sending, view, viewMessages]);

  const searchState = useConversationSearch({
    source: 'chatgpt',
    query: searchQuery,
    enabled: open && !view,
  });
  const usingRemoteSearch = searchState.status !== 'idle';
  const visible = conversations && !seeAll
    ? conversations.slice(0, SIDE_CHAT_RECENT_CONVERSATION_COUNT)
    : conversations;
  const claimedByMain = !!view && activeKey === `chatgpt:${view.id}`;

  return (
    <div
      ref={dialogRef}
      className="web-chat-popup"
      style={open ? undefined : { display: 'none' }}
      role="dialog"
      aria-label="ChatGPT"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        closeWithFocusReturn();
      }}
    >
      <SideChatResizeHandle popupRef={dialogRef} />
      <div className="web-chat-popup-header">
        {view && (
          <button
            type="button"
            className="web-chat-popup-icon-btn"
            onClick={backToHome}
            disabled={sending}
            title={ui('backToChats')}
            aria-label={ui('backToChats')}
          >
            <ChevronLeft size={16} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
        <span className="web-chat-popup-title">{view ? view.title : ui('newChat')}</span>
        {view && (
          <>
            {view.id && (
              <ContinueInCliButton
                source="chatgpt"
                conversationId={view.id}
                disabled={sending || claimedByMain}
                operation={conversationImports[conversationImportKey('chatgpt', view.id)] || null}
                onSetOpen={onSetImportOpen}
                onSetProvider={onSetImportProvider}
                onChooseFolder={onChooseImportFolder}
                onRunImport={onRunImport}
                onOpenDraft={onOpenImportDraft}
                compact
              />
            )}
            <button type="button" className="web-chat-popup-icon-btn" onClick={onToggleUsage} title={ui('usage')} aria-label={ui('openUsage')}>
              <Flame size={14} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </>
        )}
        <button
          type="button"
          className="web-chat-popup-icon-btn"
          onClick={view ? expandView : openFullDraft}
          disabled={mainChatBusy || sending || claimedByMain || (!!view && !view.id)}
          title={ui('openAsFullChat')}
          aria-label={ui('openAsFullChat')}
        >
          <ExternalLink size={14} strokeWidth={2.2} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="web-chat-popup-icon-btn"
          onClick={closeWithFocusReturn}
          title={ui('minimize')}
          aria-label={ui('minimize')}
        >
          <ChevronDown size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <div className="web-chat-popup-body" ref={bodyRef}>
        {view ? (
          viewError ? (
            <div className="loading" style={{ color: '#f87171', whiteSpace: 'pre-wrap' }}>{viewError}</div>
          ) : (
            <>
              <ChatGptTranscript source="chatgpt" conversationKey={`chatgpt:${view.id}`} messages={viewMessages} onOpenUrl={onOpenInternalBrowser}>
                {(shown) => <ChatBody
                  messages={shown}
                  loading={viewMessages === null}
                  error={null}
                  emptyText="No messages yet."
                  source="chatgpt"
                  brand="openai"
                  streaming={sending && streamingReply}
                  responding={sending}
                />}
              </ChatGptTranscript>
              {sending && !streamingReply && viewMessages !== null && <ThinkingBubble brand="openai" />}
            </>
          )
        ) : error ? (
          isCodexCliLoginRequired(error) ? (
            <div className="loading">Codex isn’t logged in. Open the Local CLI tab and click Login to sign in.</div>
          ) : (
            <div className="loading retryable" style={{ color: '#f87171', whiteSpace: 'pre-wrap' }}>
              <span>{error.message}</span>
              <button type="button" onClick={retry}>
                <RefreshCw size={13} strokeWidth={2.3} aria-hidden="true" />
                {ui('retry')}
              </button>
            </div>
          )
        ) : conversations === null ? (
          <div className="loading">Fetching conversations from ChatGPT…</div>
        ) : conversations.length === 0 ? (
          <div className="loading">No conversations found.</div>
        ) : (
          <>
            <div className="web-chat-popup-section-label">Recent chats</div>
            <ConversationSearchField
              source="chatgpt"
              value={searchQuery}
              onChange={setSearchQuery}
            />
            <LockedChatsGroup controller={lock} query={searchQuery} onOpen={(chat) => openConversation(chat.id, chat.name)} activeId={activeKey?.startsWith('chatgpt:') ? activeKey.slice(8) : null} />
            {usingRemoteSearch ? (
              <ConversationSearchResults
                source="chatgpt"
                state={searchState}
                activeKey={activeKey}
                onOpenResult={(hit) => openConversation(hit.id, hit.name)}
              />
            ) : (visible ?? []).map((c) => (
              <div
                key={c.id}
                className={`conv-item${activeKey === `chatgpt:${c.id}` ? ' active' : ''}`}
                onClick={() => openConversation(c.id, c.name)}
                onContextMenu={lock.rowMenuHandler({ id: c.id, name: c.name })}
              >
                <div className="conv-title">{c.name}</div>
                <div className="conv-preview">{timeAgo(c.updatedAt)}</div>
              </div>
            ))}
            {!usingRemoteSearch && !seeAll && (conversations.length > SIDE_CHAT_RECENT_CONVERSATION_COUNT || nextOffset !== null) && (
              <button type="button" className="web-chat-popup-see-all" onClick={() => setSeeAll(true)}>
                {ui('seeAll')}
              </button>
            )}
            {!usingRemoteSearch && seeAll && nextOffset !== null && (
              <button
                type="button"
                className="conversation-history-load-more"
                onClick={loadMore}
                disabled={loadingMore}
              >
                {loadingMore
                  ? ui('loadingMoreConversations')
                  : ui('loadMoreConversations')}
              </button>
            )}
            {!usingRemoteSearch && seeAll && loadMoreError && (
              <div className="conversation-history-load-error">
                <span>{loadMoreError}</span>
                <button type="button" onClick={loadMore} disabled={loadingMore}>{ui('retry')}</button>
              </div>
            )}
            <LockedChatsLayer controller={lock} />
          </>
        )}
      </div>
      {sendError && <div className="web-chat-popup-send-error">{sendError}</div>}
      {claimedByMain && (
        <div className="web-chat-popup-send-error" role="status">
          This conversation is already open in the main chat.
        </div>
      )}
      <form
        className="web-chat-popup-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {attachedFiles.length > 0 && (
          <span className="web-chat-popup-attachment-summary" title={attachedFiles.map((file) => file.name).join('\n')}>
            {attachedFiles.length === 1 ? attachedFiles[0].name : `${attachedFiles.length} files`}
            <button type="button" onClick={() => setAttachedFiles([])} disabled={sending} aria-label={ui('removeAttachedFiles')}>×</button>
          </span>
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const selectedFiles = Array.from(event.currentTarget.files || []);
            setAttachedFiles((files) => [...files, ...selectedFiles]);
            event.currentTarget.value = '';
          }}
        />
        <button
          type="button"
          className="web-chat-popup-composer-tool"
          onClick={() => fileInputRef.current?.click()}
          disabled={sending || claimedByMain}
          title={ui('addFiles')}
          aria-label={ui('addFiles')}
        >
          <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
        </button>
        <input
          type="text"
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          placeholder={ui('messageChatGPT')}
          disabled={sending || claimedByMain}
          aria-label={ui('messageChatGPT')}
        />
        <SideChatVoiceButton
          disabled={sending || claimedByMain}
          onTranscript={(text) => setDraftText((draft) => [draft, text].filter(Boolean).join(draft.trim() ? ' ' : ''))}
        />
        {sending ? (
          <button type="button" className="web-chat-popup-stop" onClick={stopSend} aria-label={ui('stopGenerating')} title={ui('stop')}>
            <Square size={13} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" disabled={claimedByMain || !draftText.trim()} aria-label={ui('send')}>
            <Send size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
        )}
      </form>
    </div>
  );
}

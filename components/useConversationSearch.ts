'use client';

import { useEffect, useMemo, useState } from 'react';
import type {
  ConversationSearchEntity,
  ConversationSearchHit,
  ConversationSearchState,
} from '@/lib/conversation-search-types';
import {
  CONVERSATION_SEARCH_RESULT_LIMIT,
} from '@/lib/conversation-search-types';
import {
  conversationSearchCapability,
  uiConversationSourceLabel,
  type UiConversationSource,
} from '@/lib/ui-conversation-sources';
import type { WebConversationSource } from '@/lib/web-conversation-types';
import {
  findConversationBodyMatch,
  normalizeConversationSearchText,
} from '@/lib/side-chat-body-index';

interface SearchableConversationSummary {
  id: string;
  name: string;
  updatedAt?: string;
  createdAt?: string;
  searchPreview?: string;
  entity?: ConversationSearchEntity;
  fileId?: string;
  mimeType?: string;
  fileExtension?: string;
  thumbnailUrl?: string;
}

interface UseConversationSearchInput {
  source: UiConversationSource;
  query: string;
  enabled?: boolean;
  minQueryLength?: number;
  windowItems?: readonly SearchableConversationSummary[];
  windowLoading?: boolean;
  windowError?: string | null;
}

function emptyState(source: UiConversationSource, query = ''): ConversationSearchState {
  return {
    status: 'idle',
    query,
    hits: [],
    capability: conversationSearchCapability(source),
    error: null,
  };
}

function parseTime(value: string | undefined): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

function isRecentWindowSource(source: UiConversationSource): source is WebConversationSource {
  return source === 'gemini' || source === 'grok-web';
}

function normalizeRemoteItems(
  source: UiConversationSource,
  data: unknown,
): SearchableConversationSummary[] {
  const items = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)
      ? (data as { items: unknown[] }).items
      : null;
  if (!items) return [];
  return items
    .filter((item): item is SearchableConversationSummary => {
      return !!item
        && typeof item === 'object'
        && typeof (item as SearchableConversationSummary).id === 'string'
        && typeof (item as SearchableConversationSummary).name === 'string';
    })
    .map((item) => ({
      id: item.id,
      name: item.name,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : undefined,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : undefined,
      searchPreview: typeof item.searchPreview === 'string' ? item.searchPreview : undefined,
      entity: isConversationSearchEntity(item.entity) ? item.entity : undefined,
      fileId: typeof item.fileId === 'string' ? item.fileId : undefined,
      mimeType: typeof item.mimeType === 'string' ? item.mimeType : undefined,
      fileExtension: typeof item.fileExtension === 'string' ? item.fileExtension : undefined,
      thumbnailUrl: typeof item.thumbnailUrl === 'string' ? item.thumbnailUrl : undefined,
    }))
    .slice(0, CONVERSATION_SEARCH_RESULT_LIMIT)
    .map((item) => ({
      ...item,
      searchPreview: item.searchPreview || undefined,
    }));
}

function isConversationSearchEntity(value: unknown): value is ConversationSearchEntity {
  return value === 'chat' || value === 'image' || value === 'document' || value === 'project';
}

export default function useConversationSearch({
  source,
  query,
  enabled = true,
  minQueryLength = 1,
  windowItems,
  windowLoading = false,
  windowError = null,
}: UseConversationSearchInput): ConversationSearchState {
  const capability = conversationSearchCapability(source);
  const trimmedQuery = query.trim();
  const activeQuery = enabled && trimmedQuery.length >= minQueryLength ? trimmedQuery : '';
  const [accountState, setAccountState] = useState<ConversationSearchState>(() => emptyState(source));

  useEffect(() => {
    if (capability.scope !== 'account') return;
    if (!activeQuery) {
      setAccountState(emptyState(source));
      return;
    }

    const controller = new AbortController();
    const label = uiConversationSourceLabel(source);
    const route = source === 'chatgpt' ? '/api/codex/search' : '/api/claude/conversations';

    setAccountState({
      status: 'searching',
      query: activeQuery,
      hits: [],
      capability,
      error: null,
    });

    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `${route}?query=${encodeURIComponent(activeQuery)}&limit=${CONVERSATION_SEARCH_RESULT_LIMIT}`,
          { signal: controller.signal },
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(
            typeof (data as { error?: unknown }).error === 'string'
              ? (data as { error: string }).error
              : `Could not search ${label} chats.`,
          );
        }
        const hits: ConversationSearchHit[] = normalizeRemoteItems(source, data).map((item) => ({
          source,
          entity: item.entity ?? 'chat',
          id: item.id,
          name: item.name,
          updatedAt: item.updatedAt,
          createdAt: item.createdAt,
          preview: item.searchPreview,
          matchedOn: item.searchPreview ? 'body' : 'title',
          ...(item.fileId ? { fileId: item.fileId } : {}),
          ...(item.mimeType ? { mimeType: item.mimeType } : {}),
          ...(item.fileExtension ? { fileExtension: item.fileExtension } : {}),
          ...(item.thumbnailUrl ? { thumbnailUrl: item.thumbnailUrl } : {}),
        }));
        setAccountState({
          status: 'done',
          query: activeQuery,
          hits,
          capability,
          error: null,
        });
      } catch (value) {
        if (controller.signal.aborted) return;
        setAccountState({
          status: 'error',
          query: activeQuery,
          hits: [],
          capability,
          error: value instanceof Error ? value.message : `Could not search ${label} chats.`,
        });
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeQuery, capability, source]);

  return useMemo<ConversationSearchState>(() => {
    if (!activeQuery) return emptyState(source);
    if (capability.scope === 'account') return accountState.query === activeQuery ? accountState : {
      status: 'searching',
      query: activeQuery,
      hits: [],
      capability,
      error: null,
    };
    if (windowError) {
      return {
        status: 'error',
        query: activeQuery,
        hits: [],
        capability,
        error: windowError,
      };
    }
    if (windowLoading || !windowItems) {
      return {
        status: 'searching',
        query: activeQuery,
        hits: [],
        capability,
        error: null,
      };
    }

    const normalizedQuery = normalizeConversationSearchText(activeQuery);
    const hits: ConversationSearchHit[] = [];
    for (const item of windowItems) {
      const titleMatch = normalizeConversationSearchText(item.name).includes(normalizedQuery);
      if (titleMatch) {
        hits.push({
          source,
          entity: 'chat',
          id: item.id,
          name: item.name,
          updatedAt: item.updatedAt,
          createdAt: item.createdAt,
          matchedOn: 'title',
        });
        continue;
      }
      if (!isRecentWindowSource(source)) continue;
      const bodyMatch = findConversationBodyMatch(source, item.id, normalizedQuery);
      if (!bodyMatch) continue;
      hits.push({
        source,
        entity: 'chat',
        id: item.id,
        name: item.name,
        updatedAt: item.updatedAt,
        createdAt: item.createdAt,
        preview: bodyMatch.preview,
        matchedOn: 'body',
      });
    }

    hits.sort((a, b) => {
      if (a.matchedOn !== b.matchedOn) return a.matchedOn === 'title' ? -1 : 1;
      return parseTime(b.updatedAt || b.createdAt) - parseTime(a.updatedAt || a.createdAt);
    });

    return {
      status: 'done',
      query: activeQuery,
      hits: hits.slice(0, CONVERSATION_SEARCH_RESULT_LIMIT),
      capability,
      error: null,
    };
  }, [
    accountState,
    activeQuery,
    capability,
    source,
    windowError,
    windowItems,
    windowLoading,
  ]);
}

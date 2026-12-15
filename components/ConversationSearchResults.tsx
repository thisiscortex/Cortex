'use client';

import { useCallback, useMemo, useState } from 'react';
import { Download, FileText, FolderOpen, Image as ImageIcon, MessageCircle, Search } from 'lucide-react';
import type {
  ConversationSearchEntity,
  ConversationSearchHit,
  ConversationSearchState,
} from '@/lib/conversation-search-types';
import {
  uiConversationSourceLabel,
  type UiConversationSource,
} from '@/lib/ui-conversation-sources';
import MediaPreviewModal, { type MediaPreviewItem } from './MediaPreviewModal';
import { useTranslations } from 'next-intl';

export function formatSearchResultDate(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return new Intl.DateTimeFormat(undefined, options).format(date);
}

export function ConversationSearchField({
  source,
  value,
  onChange,
  placeholder = 'Search chats' /* replaced below */,
}: {
  source: UiConversationSource;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const t = useTranslations('conversationSearch');
  return (
    <label className="web-chat-popup-search">
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder === 'Search chats' ? t('searchChatsPlaceholder') : placeholder}
        aria-label={t('searchAria', { source: uiConversationSourceLabel(source) })}
      />
    </label>
  );
}

type SearchTab = 'all' | ConversationSearchEntity;

const TABS: { id: SearchTab; label: string; entity: ConversationSearchEntity | null }[] = [
  { id: 'all', label: 'All', entity: null },
  { id: 'chat', label: 'Chats', entity: 'chat' },
  { id: 'image', label: 'Images', entity: 'image' },
  { id: 'document', label: 'Documents', entity: 'document' },
];

// The library-file proxy that fronts the Bearer-gated ChatGPT bytes. Same-origin,
// so the download filename hint on the anchor is honored by the browser.
function fileHref(fileId: string): string {
  return `/api/codex/library-file/${encodeURIComponent(fileId)}`;
}

// Cheap 256px preview for image rows; full-size only loads on download/open.
function thumbHref(thumbnailUrl: string): string {
  return `/api/codex/library-thumb?u=${encodeURIComponent(thumbnailUrl)}`;
}

export default function ConversationSearchResults({
  source,
  state,
  activeKey,
  onOpenResult,
}: {
  source: UiConversationSource;
  state: ConversationSearchState;
  activeKey: string | null;
  onOpenResult: (hit: ConversationSearchHit) => void;
}) {
  const t = useTranslations('conversationSearch');
  const [tab, setTab] = useState<SearchTab>('all');
  const [preview, setPreview] = useState<MediaPreviewItem | null>(null);
  const closePreview = useCallback(() => setPreview(null), []);
  // Tabs only make sense where non-chat entities exist — that's ChatGPT today.
  const showTabs = source === 'chatgpt';
  const label = uiConversationSourceLabel(source);

  const visibleHits = useMemo(() => {
    if (tab === 'all') return state.hits;
    return state.hits.filter((hit) => hit.entity === tab);
  }, [state.hits, tab]);

  if (state.status === 'idle') return null;
  const capabilityNote = state.capability.disclosure;
  const noun = showTabs ? 'results' : 'chats';

  const tabRow = showTabs ? (
    <div className="web-chat-popup-search-tabs" role="tablist" aria-label={t('filtersAria', { source: label })}>
      {TABS.map((entry) => (
        <button
          key={entry.id}
          type="button"
          role="tab"
          aria-selected={tab === entry.id}
          className={`web-chat-popup-search-tab${tab === entry.id ? ' active' : ''}`}
          onClick={() => setTab(entry.id)}
        >
          {t(`filter${entry.label}`)}
        </button>
      ))}
    </div>
  ) : null;

  if (state.status === 'searching') {
    return (
      <>
        {tabRow}
        <div className="web-chat-popup-no-results">{t('searching', { source: label, noun: t(noun === 'results' ? 'nounResults' : 'nounChats') })}</div>
      </>
    );
  }

  if (state.status === 'error') {
    return (
      <>
        {tabRow}
        <div className="web-chat-popup-no-results">{state.error || t('errorMsg', { source: label, noun: t(showTabs ? 'nounResults' : 'nounChats') })}</div>
      </>
    );
  }

  if (visibleHits.length === 0) {
    return (
      <>
        {tabRow}
        <div className="web-chat-popup-no-results">
          {t('noMatch', { query: state.query, noun: t(showTabs ? 'nounResults' : 'nounChats') })} {tab === 'all' ? capabilityNote : ''}
        </div>
      </>
    );
  }

  return (
    <>
      {tabRow}
      {tab === 'all' ? <div className="web-chat-popup-search-scope">{capabilityNote}</div> : null}
      {visibleHits.map((hit) => (
        <SearchResultRow
          key={`${hit.source}:${hit.entity}:${hit.id}`}
          hit={hit}
          active={activeKey === `${hit.source}:${hit.id}`}
          onOpenResult={onOpenResult}
          onPreview={setPreview}
        />
      ))}
      <MediaPreviewModal item={preview} onClose={closePreview} />
    </>
  );
}

function SearchResultRow({
  hit,
  active,
  onOpenResult,
  onPreview,
}: {
  hit: ConversationSearchHit;
  active: boolean;
  onOpenResult: (hit: ConversationSearchHit) => void;
  onPreview: (item: MediaPreviewItem) => void;
}) {
  const t = useTranslations('conversationSearch');
  const date = formatSearchResultDate(hit.updatedAt || hit.createdAt);

  if (hit.entity === 'image' && hit.fileId) {
    const href = fileHref(hit.fileId);
    const thumbSrc = hit.thumbnailUrl ? thumbHref(hit.thumbnailUrl) : href;
    return (
      <div className="web-chat-popup-search-result media">
        <button
          type="button"
          className="web-chat-popup-search-result-thumb"
          onClick={() => onPreview({ kind: 'image', name: hit.name, href })}
          title={t('previewTitle')}
          aria-label={t('previewAria', { name: hit.name })}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={thumbSrc} alt={hit.name} loading="lazy" />
        </button>
        <span className="web-chat-popup-search-result-copy">
          <span className="conv-title">{hit.name}</span>
          {date ? <time dateTime={hit.updatedAt || undefined}>{date}</time> : null}
        </span>
        <a className="web-chat-popup-search-result-action" href={href} download={hit.name} title={t('downloadTitle')} aria-label={t('downloadAria', { name: hit.name })}>
          <Download size={16} strokeWidth={1.8} aria-hidden="true" />
        </a>
      </div>
    );
  }

  if (hit.entity === 'document' && hit.fileId) {
    const href = fileHref(hit.fileId);
    const ext = hit.fileExtension ? hit.fileExtension.toUpperCase() : null;
    return (
      <div className="web-chat-popup-search-result media">
        <button
          type="button"
          className="web-chat-popup-search-result-doc"
          onClick={() => onPreview({ kind: 'document', name: hit.name, href, extension: hit.fileExtension })}
          title={t('previewTitle')}
          aria-label={t('previewAria', { name: hit.name })}
        >
          <FileText size={18} strokeWidth={1.8} aria-hidden="true" />
        </button>
        <span className="web-chat-popup-search-result-copy">
          <span className="conv-title">{hit.name}</span>
          <span className="web-chat-popup-search-result-preview">
            {ext ? `${ext}` : t('entityDocument')}{date ? ` · ${date}` : ''}
          </span>
        </span>
        <a className="web-chat-popup-search-result-action" href={href} download={hit.name} title={t('downloadTitle')} aria-label={t('downloadAria', { name: hit.name })}>
          <Download size={16} strokeWidth={1.8} aria-hidden="true" />
        </a>
      </div>
    );
  }

  if (hit.entity === 'project') {
    // Projects have no local preview or download — surface them read-only.
    return (
      <div className="web-chat-popup-search-result project">
        <FolderOpen size={18} strokeWidth={1.8} aria-hidden="true" />
        <span className="web-chat-popup-search-result-copy">
          <span className="conv-title">{hit.name}</span>
          <span className="web-chat-popup-search-result-preview">{t('entityProject')}</span>
        </span>
        {date ? <time dateTime={hit.updatedAt || undefined}>{date}</time> : null}
      </div>
    );
  }

  const Icon = hit.entity === 'image' ? ImageIcon : MessageCircle;
  return (
    <button
      type="button"
      className={`web-chat-popup-search-result conv-item${active ? ' active' : ''}`}
      onClick={() => onOpenResult(hit)}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
      <span className="web-chat-popup-search-result-copy">
        <span className="conv-title">{hit.name}</span>
        {hit.preview ? <span className="web-chat-popup-search-result-preview">{hit.preview}</span> : null}
      </span>
      <time dateTime={hit.updatedAt || undefined}>{date}</time>
    </button>
  );
}

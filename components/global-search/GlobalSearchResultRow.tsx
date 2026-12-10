'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Loader2, MessageSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import GlobalSearchHighlight from '../GlobalSearchHighlight';
import type { SessionMatch } from '@/lib/session-match-search';
import useSessionMatches, { type SessionMatchesState } from './useSessionMatches';
import styles from './global-search.module.css';

function formatDate(value: string | number | undefined): string | null {
  if (value === undefined || value === '') return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toLocaleString() : null;
}

export type RevealTarget = SessionMatch['reveal'];

function SessionMatches({ state, query, onOpen }: {
  state: SessionMatchesState;
  query: string;
  onOpen: (reveal?: RevealTarget) => void;
}) {
  const t = useTranslations('globalSearch');

  if (state.status === 'loading') {
    return (
      <div className={styles.moreNote}>
        <Loader2 size={12} aria-hidden="true" className={styles.spin} /> {t('sessionLoading')}
      </div>
    );
  }
  if (state.status === 'error') return <div className={styles.moreError}>{state.error}</div>;
  if (state.matches.length === 0) return <div className={styles.moreNote}>{t('sessionNoMatches')}</div>;

  return (
    <div className={styles.moreList}>
      <div className={styles.moreNote}>{t('sessionMatchCount', { count: state.total })}</div>
      {state.matches.map((match) => {
        const date = formatDate(match.timestamp);
        return (
          <button key={match.index} type="button" className={styles.matchRow} onClick={() => onOpen(match.reveal)}>
            <span className={styles.meta}>
              {date && <span>{date}</span>}
              {date && <span aria-hidden="true">·</span>}
              <span>{match.role === 'user' ? t('roleYou') : t('roleAssistant')}</span>
            </span>
            <span className={styles.snippet}>
              <GlobalSearchHighlight text={match.excerpt} query={query} />
            </span>
          </button>
        );
      })}
      {state.total > state.matches.length && (
        <div className={styles.moreNote}>{t('sessionMoreHidden', { count: state.total - state.matches.length })}</div>
      )}
    </div>
  );
}

/** True once `target` has scrolled into view; stays true. Off when `enabled` is false. */
function useSeenOnce(target: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = target.current;
    if (!enabled || seen || !node) return;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [target, enabled, seen]);
  return seen;
}

/**
 * One conversation result, shared by local and web sections so they read the
 * same: title (+ optional folder label), excerpt, then "date · detail", and a
 * per-chat "See more" when `transcriptUrl` can be read. With `prefetchCount`
 * the transcript is read once the row is on screen, so "See more (N)" shows
 * how many messages match; otherwise the count appears after the first expand.
 */
export default function GlobalSearchResultRow({
  title,
  folderLabel,
  snippet,
  timestamp,
  detail,
  detailTitle,
  query,
  active,
  transcriptUrl,
  prefetchCount = false,
  onOpen,
  onHover,
}: {
  title: string;
  folderLabel?: ReactNode;
  snippet?: string;
  timestamp?: string | number;
  /** Secondary meta after the date: match kind for web chats, session id for local ones. */
  detail?: ReactNode;
  detailTitle?: string;
  query: string;
  active: boolean;
  transcriptUrl: string | null;
  /** Read the transcript when the row is visible, to show the match count before expanding. */
  prefetchCount?: boolean;
  /** `reveal` is set when a specific message of the chat was picked. */
  onOpen: (reveal?: RevealTarget) => void;
  onHover: () => void;
}) {
  const t = useTranslations('globalSearch');
  const [expanded, setExpanded] = useState(false);
  // Once opened, keep the transcript loaded so collapsing keeps the count.
  const [opened, setOpened] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const seen = useSeenOnce(rowRef, prefetchCount && !!transcriptUrl);
  const state = useSessionMatches(transcriptUrl && (opened || seen) ? transcriptUrl : null, query);
  const count = state.status === 'ready' ? state.total : null;
  const date = formatDate(timestamp);

  return (
    <div ref={rowRef} className={styles.row}>
      <button
        type="button"
        className={`${styles.rowButton} ${active ? styles.rowActive : ''}`}
        onClick={() => onOpen()}
        onMouseEnter={onHover}
      >
        <MessageSquare size={15} aria-hidden="true" className={styles.icon} />
        <span className={styles.text}>
          <span className={styles.head}>
            <span className={styles.title}><GlobalSearchHighlight text={title} query={query} /></span>
            {folderLabel}
          </span>
          {snippet && (
            <span className={styles.snippet}><GlobalSearchHighlight text={snippet} query={query} /></span>
          )}
          <span className={styles.meta}>
            {date && <span>{date}</span>}
            {date && detail ? <span aria-hidden="true">·</span> : null}
            {detail ? <span className={styles.detail} title={detailTitle}>{detail}</span> : null}
          </span>
        </span>
        <ArrowRight size={14} aria-hidden="true" className={styles.arrow} />
      </button>
      {transcriptUrl && (
        <div className={styles.more}>
          <button
            type="button"
            className={styles.seeMore}
            aria-expanded={expanded}
            onClick={() => { setOpened(true); setExpanded((value) => !value); }}
          >
            {expanded ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
            {expanded ? t('seeLess') : t('seeMore')}
            {count !== null && <span className={styles.seeMoreCount}>({count})</span>}
          </button>
          {expanded && <SessionMatches state={state} query={query} onOpen={onOpen} />}
        </div>
      )}
    </div>
  );
}

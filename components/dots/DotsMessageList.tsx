'use client';

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowDown, RotateCcw, Trash2 } from 'lucide-react';
import MarkdownMessage from '../markdown/MarkdownMessage';
import type { DotSummary } from '@/lib/dots/types';
import type { DotViewMessage } from './useDotsState';
import DotAvatar from './DotAvatar';
import { DotsActivityCard, DotsLinkCard } from './DotsAttachments';
import styles from './dots.module.css';

const GROUP_GAP_MS = 5 * 60_000;
const NEAR_BOTTOM_PX = 96;

interface DotsMessageListProps {
  dot: DotSummary;
  messages: DotViewMessage[];
  awaiting: boolean;
  earlierState: 'idle' | 'loading' | 'done';
  onLoadEarlier: () => void;
  onRetry: (requestId: string) => void;
  onDiscard: (requestId: string) => void;
}

function dayKey(iso: string): string {
  const date = new Date(iso);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** A local send and its server copy share the request id, so React keeps one bubble. */
function messageKey(message: DotViewMessage): string {
  return message.requestId ? `r:${message.requestId}` : message.id;
}

function sameGroup(a: DotViewMessage | undefined, b: DotViewMessage): boolean {
  return !!a && a.fromDot === b.fromDot && dayKey(a.createdAt) === dayKey(b.createdAt)
    && Math.abs(Date.parse(b.createdAt) - Date.parse(a.createdAt)) < GROUP_GAP_MS;
}

export default function DotsMessageList({ dot, messages, awaiting, earlierState, onLoadEarlier, onRetry, onDiscard }: DotsMessageListProps) {
  const t = useTranslations('dots');
  const locale = useLocale();
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const initialIdsRef = useRef<Set<string> | null>(null);
  const lastKeyRef = useRef<string>('');
  const restoreFromBottomRef = useRef<number | null>(null);
  const [showJump, setShowJump] = useState(false);

  if (initialIdsRef.current === null) initialIdsRef.current = new Set(messages.map(messageKey));

  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
  const day = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'short', day: 'numeric' });
  const dayLabel = (iso: string) => {
    const today = dayKey(new Date().toISOString());
    const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString());
    const key = dayKey(iso);
    return key === today ? t('today') : key === yesterday ? t('yesterday') : day.format(new Date(iso));
  };

  const scrollToBottom = (smooth: boolean) => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  // Keep the view pinned: jump on open, follow new messages when at the bottom,
  // always follow your own send, and hold position while older pages load above.
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (restoreFromBottomRef.current !== null) {
      node.scrollTop = node.scrollHeight - restoreFromBottomRef.current;
      restoreFromBottomRef.current = null;
      return;
    }
    const last = messages[messages.length - 1];
    const key = `${last ? messageKey(last) : ''}|${awaiting}`;
    const first = lastKeyRef.current === '';
    if (key === lastKeyRef.current) return;
    lastKeyRef.current = key;
    if (first) { scrollToBottom(false); return; }
    if (atBottomRef.current || (last && !last.fromDot)) scrollToBottom(true);
    else setShowJump(true);
  }, [messages, awaiting]);

  useEffect(() => {
    if (earlierState === 'loading') {
      const node = scrollRef.current;
      if (node) restoreFromBottomRef.current = node.scrollHeight - node.scrollTop;
    }
  }, [earlierState]);

  const onScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    atBottomRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < NEAR_BOTTOM_PX;
    if (atBottomRef.current) setShowJump(false);
    if (node.scrollTop < 40 && earlierState === 'idle' && messages.length >= 20) onLoadEarlier();
  };

  return (
    <div className={styles.listWrap}>
      <div ref={scrollRef} className={styles.list} onScroll={onScroll} role="log" aria-live="polite" aria-label={t('conversation', { name: dot.name })}>
        {earlierState === 'done' || messages.length < 20 ? (
          <div className={styles.beginning}>
            <DotAvatar dot={dot} size={56} />
            <div className={styles.beginningName}>{dot.name}</div>
            <div className={styles.beginningText}>{messages.length ? t('beginning', { name: dot.name }) : t('emptyBody', { name: dot.name })}</div>
          </div>
        ) : (
          <button type="button" className={styles.loadEarlier} onClick={onLoadEarlier} disabled={earlierState === 'loading'}>
            {earlierState === 'loading' ? t('loadingEarlier') : t('loadEarlier')}
          </button>
        )}

        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const next = messages[index + 1];
          const newDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt);
          const groupStart = !sameGroup(previous, message);
          const groupEnd = !next || !sameGroup(message, next);
          const key = messageKey(message);
          const fresh = !initialIdsRef.current!.has(key);
          const rowClass = [
            styles.row,
            message.fromDot ? styles.rowDot : styles.rowMe,
            groupStart ? styles.groupStart : '',
            fresh ? styles.fresh : '',
          ].filter(Boolean).join(' ');
          const bubbleClass = [
            styles.message,
            message.fromDot ? styles.fromDot : styles.fromMe,
            groupEnd ? styles.tail : '',
            message.status === 'sending' ? styles.sending : '',
            message.status === 'failed' ? styles.failed : '',
          ].filter(Boolean).join(' ');
          return (
            <Fragment key={key}>
              {newDay && <div className={styles.daySeparator}><span>{dayLabel(message.createdAt)}</span></div>}
              <div className={rowClass}>
                {message.fromDot && (
                  <span className={styles.rowAvatar}>{groupEnd ? <DotAvatar dot={dot} size={26} /> : null}</span>
                )}
                <div className={styles.messageColumn}>
                  {message.activity ? <DotsActivityCard activity={message.activity} /> : null}
                  {!message.activity && message.text.trim() ? (
                    <div className={bubbleClass} title={time.format(new Date(message.createdAt))}>
                      {message.fromDot
                        ? <MarkdownMessage text={message.text} variant="compact" identity={`dot:${message.id}`} />
                        : <span className={styles.plainText}>{message.text}</span>}
                    </div>
                  ) : null}
                  {message.links?.map((link, i) => <DotsLinkCard key={`${i}:${link.url}`} link={link} />)}
                  {groupEnd && message.status !== 'failed' && (
                    <span className={styles.meta}>
                      {message.status === 'sending' ? t('sending') : time.format(new Date(message.createdAt))}
                    </span>
                  )}
                  {message.status === 'failed' && message.requestId && (
                    <span className={styles.failedMeta}>
                      {t('failed')}
                      <button type="button" onClick={() => onRetry(message.requestId!)}><RotateCcw size={11} aria-hidden="true" />{t('retry')}</button>
                      <button type="button" onClick={() => onDiscard(message.requestId!)} aria-label={t('discard')}><Trash2 size={11} aria-hidden="true" /></button>
                    </span>
                  )}
                </div>
              </div>
            </Fragment>
          );
        })}

        {awaiting && (
          <div className={`${styles.row} ${styles.rowDot} ${styles.groupStart} ${styles.fresh}`} aria-label={t('statusWorking', { name: dot.name })}>
            <span className={styles.rowAvatar}><DotAvatar dot={dot} size={26} working /></span>
            <div className={`${styles.message} ${styles.fromDot} ${styles.tail} ${styles.typing}`}>
              <span /><span /><span />
            </div>
          </div>
        )}
      </div>
      {showJump && (
        <button type="button" className={styles.jump} onClick={() => { setShowJump(false); scrollToBottom(true); }}>
          <ArrowDown size={13} strokeWidth={2.4} aria-hidden="true" />{t('newMessages')}
        </button>
      )}
    </div>
  );
}

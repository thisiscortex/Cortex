'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RotateCcw, X } from 'lucide-react';
import { useAppStore } from '@/lib/stores/app-store';
import type { SessionSideChatTargetRef } from '@/lib/stores/slices/session-side-chat-slice';
import { SideChatComposer } from './SideChatComposer';
import { SideChatMessageList } from './SideChatMessageList';
import { useSessionSideChat } from './useSessionSideChat';
import styles from './session-side-chat.module.css';

/** Class the right dock takes while it holds the side chat. */
export const sessionSideChatDockClass = styles.dock;
const REQUEST_CLOSE_EVENT = 'cortex:session-side-chat-request-close';

export function requestSessionSideChatClose(): void {
  window.dispatchEvent(new Event(REQUEST_CLOSE_EVENT));
}

/**
 * Docked side chat for the active local session: a read-only, ephemeral fork
 * that answers questions without touching the main transcript.
 */
export function SessionSideChatPanel() {
  const t = useTranslations('sessionSideChat');
  const target = useAppStore((state) => state.sessionSideChatTarget);
  const close = useAppStore((state) => state.closeSessionSideChat);
  if (!target) {
    return (
      <section className={styles.panel} aria-label={t('title')}>
        <PanelHeader title={t('title')} subtitle={null} onClose={close} closeLabel={t('close')} />
        <p className={styles.empty}>{t('unavailable')}</p>
      </section>
    );
  }
  // One instance per session so the draft never leaks between sessions.
  return <SessionSideChatBody key={`${target.provider}:${target.sessionId}`} target={target} onHide={close} />;
}

function SessionSideChatBody({ target, onHide }: { target: SessionSideChatTargetRef; onHide: () => void }) {
  const t = useTranslations('sessionSideChat');
  const { entry, start, send, interrupt, stop } = useSessionSideChat(target);
  const prefill = useAppStore((state) => state.sessionSideChatPrefill);
  const consumePrefill = useAppStore((state) => state.consumeSessionSideChatPrefill);
  const [draft, setDraft] = useState('');
  const [focusKey, setFocusKey] = useState(0);
  const [confirmingClose, setConfirmingClose] = useState(false);
  // A message sent while the fork is still starting goes out once it is ready.
  const [queued, setQueued] = useState<string | null>(null);

  useEffect(() => {
    if (entry.status === 'idle') void start();
  }, [entry.status, start]);

  // Apply each quote once; effects can run twice (React Strict Mode, remounts).
  const appliedPrefill = useRef<number | null>(null);
  useEffect(() => {
    if (!prefill || appliedPrefill.current === prefill.id) return;
    appliedPrefill.current = prefill.id;
    consumePrefill(prefill.id);
    setDraft((value) => (value.trim() ? `${value.trimEnd()}\n\n${prefill.text}` : prefill.text));
    setFocusKey((value) => value + 1);
  }, [prefill, consumePrefill]);

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    if (entry.status === 'ready') void send(text);
    else setQueued(text);
  };

  useEffect(() => {
    if (!queued) return;
    if (entry.status === 'ready') {
      setQueued(null);
      void send(queued);
    } else if (entry.status === 'failed' || entry.status === 'ended') {
      // Give the text back rather than dropping it.
      setQueued(null);
      setDraft((value) => (value.trim() ? value : queued));
    }
  }, [queued, entry.status, send]);

  const endSideChat = useCallback(() => {
    setConfirmingClose(false);
    void stop();
    onHide();
  }, [onHide, stop]);

  const requestClose = useCallback(() => {
    if (entry.messages.length && !entry.expired) setConfirmingClose(true);
    else endSideChat();
  }, [endSideChat, entry.expired, entry.messages.length]);

  useEffect(() => {
    window.addEventListener(REQUEST_CLOSE_EVENT, requestClose);
    return () => window.removeEventListener(REQUEST_CLOSE_EVENT, requestClose);
  }, [requestClose]);

  const streaming = entry.status === 'streaming';
  return (
    <div className={styles.wrap}>
      <section className={styles.panel} aria-label={t('title')}>
        <PanelHeader title={t('title')} subtitle={t('subtitle')} onClose={requestClose} closeLabel={t('close')} />
        <SideChatMessageList messages={entry.messages} emptyText={entry.status === 'starting' ? t('starting') : t('empty')} />
        {queued ? <div className={styles.notice}>{t('queued')}</div> : null}
        {entry.status === 'failed' && entry.notice ? (
          <div className={styles.notice} role="alert">
            {entry.notice}
            <div className={styles.noticeActions}>
              <button type="button" className={styles.textButton} onClick={() => void start()}>
                <RotateCcw size={12} aria-hidden="true" /> {t('retry')}
              </button>
            </div>
          </div>
        ) : null}
        {entry.status === 'ended' ? (
          <div className={styles.notice}>
            {t('expired')}
            <div className={styles.noticeActions}>
              <button type="button" className={styles.textButton} onClick={() => void start()}>{t('startNew')}</button>
            </div>
          </div>
        ) : null}
        <SideChatComposer
          value={draft}
          onChange={setDraft}
          onSend={submit}
          onInterrupt={() => void interrupt()}
          streaming={streaming}
          disabled={queued !== null || (entry.status !== 'ready' && entry.status !== 'starting')}
          focusKey={focusKey}
        />
      </section>
      {confirmingClose ? (
        <div className={styles.confirm} role="alertdialog" aria-modal="true" aria-labelledby="side-chat-close-title">
          <div className={styles.confirmCard}>
            <h3 id="side-chat-close-title">{t('confirmTitle')}</h3>
            <p>{t('confirmBody')}</p>
            <div className={styles.noticeActions}>
              <button type="button" className={styles.textButton} onClick={() => setConfirmingClose(false)} autoFocus>
                {t('cancel')}
              </button>
              <button type="button" className={`${styles.textButton} ${styles.danger}`} onClick={endSideChat}>
                {t('confirmClose')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PanelHeader({ title, subtitle, onClose, closeLabel }: {
  title: string;
  subtitle: string | null;
  onClose: () => void;
  closeLabel: string;
}) {
  return (
    <header className={styles.header}>
      <div className={styles.title}>
        {title}
        {subtitle ? <span className={styles.subtitle}>{subtitle}</span> : null}
      </div>
      <button type="button" className={styles.iconButton} onClick={onClose} aria-label={closeLabel} title={closeLabel}>
        <X size={16} aria-hidden="true" />
      </button>
    </header>
  );
}

export default SessionSideChatPanel;

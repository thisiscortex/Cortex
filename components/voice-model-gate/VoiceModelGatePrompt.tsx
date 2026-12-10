'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import CodexCliLoginCard from '@/components/provider-onboarding/CodexCliLoginCard';
import type { VoiceModelPromptSource } from '@/lib/stores/slices/voice-model-gate-slice';
import type { VoiceModelState } from '@/lib/voice/model-gate';
import VoiceModelDownloadCard from './VoiceModelDownloadCard';
import styles from './voice-model-gate.module.css';

const ignoreInternalBrowser = async () => {};

/**
 * Composite: "Voice for Cortex" - two one-click ways to talk. Card A is the
 * existing Codex sign-in flow (the same card the App Store error block uses),
 * card B downloads the offline Pocket voice with progress, cancel and resume.
 */
export default function VoiceModelGatePrompt({ source, state, busy, requestError, onDownload, onCancel, onLoggedIn, onClose }: {
  source: VoiceModelPromptSource;
  state: VoiceModelState | null;
  busy: boolean;
  requestError: string | null;
  onDownload: () => void;
  onCancel: () => void;
  onLoggedIn: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('voiceModelGate');
  const frameRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeCallback.current(); return; }
      if (event.key !== 'Tab') return;
      const controls = Array.from(frameRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? []);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    return () => { document.removeEventListener('keydown', handleKey); previous?.focus(); };
  }, []);

  if (typeof document === 'undefined') return null;
  const showCodex = source === 'live-voice';
  const downloading = state?.phase === 'downloading';

  return createPortal(
    <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={frameRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="voice-model-title">
        <header className={styles.header}>
          <div>
            <h2 id="voice-model-title">{t('title')}</h2>
            <p>{showCodex ? t('subtitle') : t('subtitleOffline')}</p>
          </div>
          <button ref={closeRef} type="button" className={styles.close} aria-label={t('close')} onClick={onClose}>×</button>
        </header>
        <div className={`${styles.options} ${showCodex ? styles.two : ''}`}>
          {showCodex && (
            <section className={styles.card} aria-labelledby="voice-model-a-title">
              <h3 id="voice-model-a-title" className={styles.cardTitle}>{t('codexTitle')}</h3>
              <p className={styles.cardBody}>{t('codexBody')}</p>
              <CodexCliLoginCard
                onOpenInternalBrowser={ignoreInternalBrowser}
                onCloseInternalBrowser={ignoreInternalBrowser}
                onLoggedIn={onLoggedIn}
              />
            </section>
          )}
          <VoiceModelDownloadCard state={state} busy={busy} requestError={requestError} onDownload={onDownload} onCancel={onCancel} />
        </div>
        <footer className={styles.footer}>
          <span>{downloading ? t('footerBackground') : t('footerLater')}</span>
          <button type="button" onClick={onClose}>{downloading ? t('hide') : t('notNow')}</button>
        </footer>
      </div>
    </AppOverlay>,
    document.body,
  );
}

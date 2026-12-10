'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '@/components/NativeViewOcclusion';
import type { LocalVoiceRepairProgress, LiveVoiceFailure } from '@/components/chat/types';
import type { VoiceInstallProgress } from '@/lib/voice/types';
import styles from './voice-setup.module.css';
import { usePlatformSupport } from '../platform-support/usePlatformSupport';

type SttSetup = {
  needed: boolean;
  installing: boolean;
  progress: VoiceInstallProgress | null;
  failure: LiveVoiceFailure | null;
  onInstall: () => void;
  onCopySetup: () => void;
};

type TtsSetup = {
  needed: boolean;
  installing: boolean;
  progress: LocalVoiceRepairProgress | null;
  error: string | null;
  onInstall: () => void;
};

export function VoiceSetupDialog({ stt, tts, onClose }: {
  stt: SttSetup;
  tts: TtsSetup;
  onClose: () => void;
}) {
  const t = useTranslations('chat');
  const platformReason = usePlatformSupport();
  const ttsUnsupported = platformReason('pocket-tts');
  const closeRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCallback.current();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(frameRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? []);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      previous?.focus();
    };
  }, []);

  if (typeof document === 'undefined') return null;
  const step = stt.progress?.stage;
  const stepNumber = step === 'complete' ? 4
    : step === 'verifying' ? 4
      : step === 'model' ? 3
        : step === 'runtime_extract' || step === 'runtime_ready' || step === 'package' || step === 'package_repair' || step === 'fallback' ? 2 : 1;
  const stepLabel = step === 'runtime_download' ? t('voiceSetupDownloadingRuntime')
    : step === 'runtime_extract' ? t('voiceSetupExtractingRuntime')
      : step === 'runtime_ready' ? t('voiceSetupRuntimeReady')
      : step === 'package_repair' ? t('voiceSetupRepairingEngine')
    : step === 'package' ? t('voiceSetupInstallingEngine')
      : step === 'model' ? t('voiceSetupDownloadingModel')
        : step === 'verifying' ? t('voiceSetupVerifying')
          : step === 'fallback' ? t('voiceSetupFallback')
            : step === 'complete' ? t('voiceSetupReady')
              : t('voiceSetupPreparing');
  const ttsByteProgress = tts.progress?.stage === 'runtime_download' || tts.progress?.stage === 'model_download'
    ? tts.progress.totalBytes && tts.progress.receivedBytes !== undefined
      ? Math.round(tts.progress.receivedBytes / tts.progress.totalBytes * 100) : null
    : null;

  return createPortal(
    <AppOverlay className={styles.backdrop} role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div ref={frameRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="voice-setup-title">
        <header className={styles.header}>
          <div>
            <h2 id="voice-setup-title">{t('voiceSetupTitle')}</h2>
            <p>{t('voiceSetupDescription')}</p>
          </div>
          <button ref={closeRef} type="button" className={styles.close} aria-label={t('voiceSetupClose')} onClick={onClose}>×</button>
        </header>
        <div className={styles.body}>
          {stt.needed && <section className={styles.card} aria-labelledby="voice-setup-stt-title">
            <h3 id="voice-setup-stt-title">{t('voiceSetupStt')}</h3>
            {stt.installing ? <>
              <p role="status" aria-live="polite">{stepLabel}</p>
              {step === 'runtime_download' && stt.progress?.totalBytes && stt.progress.receivedBytes !== undefined
                ? <>
                  <div className={styles.track} role="progressbar" aria-label={t('voiceSetupDownloadingRuntime')}
                    aria-valuemin={0} aria-valuemax={100}
                    aria-valuenow={Math.round(stt.progress.receivedBytes / stt.progress.totalBytes * 100)}>
                    <span style={{ width: `${Math.round(stt.progress.receivedBytes / stt.progress.totalBytes * 100)}%` }} />
                  </div>
                  <small>{t('voiceSetupRuntimeBytes', {
                    received: Math.floor(stt.progress.receivedBytes / 1024 ** 2),
                    total: Math.ceil(stt.progress.totalBytes / 1024 ** 2),
                  })}</small>
                </>
                : <>
                  <div className={styles.steps} role="progressbar" aria-label={t('installingLocalSpeechModel')}
                    aria-valuemin={1} aria-valuemax={4} aria-valuenow={stepNumber}
                    aria-valuetext={t('voiceSetupStep', { step: stepNumber, total: 4, label: stepLabel })}>
                    {Array.from({ length: 4 }, (_, index) => <span key={index} className={index < stepNumber ? styles.done : ''} />)}
                  </div>
                  <small>{t('voiceSetupStep', { step: stepNumber, total: 4, label: stepLabel })}</small>
                </>}
            </> : <>
              <p role="alert">{stt.failure?.code === 'model_missing'
                ? t('voiceSetupSttMissing')
                : stt.failure?.message || t('voiceSetupSttMissing')}</p>
              <div className={styles.actions}>
                {stt.failure?.canAutoInstall && <button type="button" className={styles.primary} onClick={stt.onInstall}>{t('voiceSetupInstallStt')}</button>}
                {stt.failure?.installCommand && <button type="button" onClick={stt.onCopySetup}>{t('voiceSetupCopySetup')}</button>}
              </div>
            </>}
          </section>}
          {tts.needed && <section className={styles.card} aria-labelledby="voice-setup-tts-title">
            <h3 id="voice-setup-tts-title">{t('voiceSetupTts')}</h3>
            {tts.installing ? <>
              <p role="status" aria-live="polite">{tts.progress?.phase || t('voiceSetupPreparing')}</p>
              {ttsByteProgress !== null && tts.progress?.totalBytes && tts.progress.receivedBytes !== undefined ? <>
                <div className={styles.track} role="progressbar"
                  aria-label={t(tts.progress.stage === 'model_download' ? 'voiceSetupDownloadingModel' : 'voiceSetupDownloadingRuntime')}
                  aria-valuemin={0} aria-valuemax={100} aria-valuenow={ttsByteProgress}>
                  <span style={{ width: `${ttsByteProgress}%` }} />
                </div>
                <small>{t('voiceSetupRuntimeBytes', {
                  received: Math.floor(tts.progress.receivedBytes / 1024 ** 2),
                  total: Math.ceil(tts.progress.totalBytes / 1024 ** 2),
                })}</small>
              </> : <>
                <div className={styles.track} role="progressbar" aria-label={t('installingLocalJarvisVoice')}
                  aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(97, tts.progress?.progress ?? 0)}>
                  <span style={{ width: `${Math.min(97, tts.progress?.progress ?? 0)}%` }} />
                </div>
                <small>{t('voiceSetupEstimatedProgress', { percent: Math.min(97, tts.progress?.progress ?? 0) })}</small>
              </>}
            </> : <>
              <p role={tts.error ? 'alert' : 'status'}>{ttsUnsupported || tts.error || t('voiceSetupTtsMissing')}</p>
              <button type="button" className={styles.primary} disabled={!!ttsUnsupported} title={ttsUnsupported || undefined} onClick={tts.onInstall}>{t('installLocalJarvisVoice')}</button>
            </>}
          </section>}
        </div>
        <footer className={styles.footer}>
          <span>{t('voiceSetupContinueText')}</span>
          <button type="button" onClick={onClose}>{t('voiceSetupKeepWorking')}</button>
        </footer>
      </div>
    </AppOverlay>,
    document.body,
  );
}

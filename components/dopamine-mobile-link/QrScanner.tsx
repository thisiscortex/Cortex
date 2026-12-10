'use client';

import { useRef } from 'react';
import { useTranslations } from 'next-intl';
import styles from './dopamine-mobile-link.module.css';
import { useQrScanner, type ScannerState } from './useQrScanner';

const FAILURE_KEYS = { denied: 'cameraDenied', nocamera: 'noCamera', error: 'cameraError' } as const;

export function QrScanner({
  onCode,
  onFailure,
}: {
  onCode: (code: string) => void;
  /** Called when the camera cannot be used so the dialog can offer pasting the code. */
  onFailure: (state: Exclude<ScannerState, 'starting' | 'scanning'>) => void;
}) {
  const t = useTranslations('dopamineMobileLink');
  const video = useRef<HTMLVideoElement>(null);
  const state = useQrScanner(video, onCode);
  const failed = state === 'denied' || state === 'nocamera' || state === 'error';

  return (
    <div className={styles.scanner}>
      <video ref={video} className={styles.video} muted playsInline aria-label={t('scanTitle')} />
      {state === 'starting' ? <p className={styles.overlayText}>{t('starting')}</p> : null}
      {failed ? (
        <div className={styles.overlayText} role="alert">
          <p>{t(FAILURE_KEYS[state])}</p>
          <button type="button" className={styles.link} onClick={() => onFailure(state)}>{t('pasteInstead')}</button>
        </div>
      ) : null}
    </div>
  );
}

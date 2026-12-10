'use client';

import { KeyRound, Plug } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import type { GmailSource } from './useGmailAutoReply';
import styles from './gmail-auto-reply.module.css';

interface Props {
  onChoose: (source: GmailSource) => void;
  onCancel: () => void;
}

/** The popup behind Connect: create a Google app, or use the provider's Gmail connector. */
export default function GmailSourceDialog({ onChoose, onCancel }: Props) {
  const t = useTranslations('gmailAutoReply');
  return (
    <AppOverlay className="qr-overlay" onClick={onCancel}>
      <div
        className={`qr-card ${styles.sourceCard}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gmail-source-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }}
      >
        <div className="qr-title" id="gmail-source-title">{t('chooseSourceTitle')}</div>
        <div className="qr-subtitle">{t('chooseSourceBody')}</div>
        <div className={styles.sourceOptions}>
          <button type="button" className={styles.sourceOption} autoFocus onClick={() => onChoose('google')}>
            <KeyRound size={18} aria-hidden="true" />
            <strong>{t('sourceGoogle')}</strong>
            <span>{t('sourceGoogleHint')}</span>
          </button>
          <button type="button" className={styles.sourceOption} onClick={() => onChoose('connector')}>
            <Plug size={18} aria-hidden="true" />
            <strong>{t('sourceConnector')}</strong>
            <span>{t('sourceConnectorHint')}</span>
          </button>
        </div>
        <button type="button" className="qr-dismiss" onClick={onCancel}>{t('chooseSourceCancel')}</button>
      </div>
    </AppOverlay>
  );
}

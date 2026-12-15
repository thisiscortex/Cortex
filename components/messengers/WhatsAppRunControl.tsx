'use client';

import { Play, QrCode, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import WhatsAppProgressBar from './WhatsAppProgressBar';
import styles from './whatsapp-run-control.module.css';

interface Props {
  state: { text: string; color: string };
  running: boolean;
  busy: boolean;
  stopping: boolean;
  /** A QR code is waiting to be scanned. */
  qrWaiting: boolean;
  /** undefined = no bar, null = indeterminate, number = determinate percent. */
  progress?: number | null;
  onToggle: () => void;
  onShowQr: () => void;
}

/** Status + Start/Stop (and Show QR) at the top of the WhatsApp settings popup. */
export default function WhatsAppRunControl({ state, running, busy, stopping, qrWaiting, progress, onToggle, onShowQr }: Props) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('messengers');
  const label = busy ? '…' : stopping ? t('actionStopping') : running ? t('actionStop') : t('actionStart');
  return (
    <div className={styles.card}>
      <div className={styles.status}>
        <span className={styles.dot} style={{ background: running ? state.color : undefined }} aria-hidden="true" />
        <span className={styles.text} style={{ color: running ? state.color : undefined }}>{state.text}</span>
      </div>
      <div className={styles.actions}>
        {qrWaiting && (
          <button type="button" className={styles.qr} onClick={onShowQr}>
            <QrCode size={13} strokeWidth={2.3} aria-hidden="true" />
            {ui('showQR')}
          </button>
        )}
        <button
          type="button"
          className={`${styles.toggle} ${running ? styles.stop : styles.start}`}
          disabled={busy || stopping}
          onClick={onToggle}
        >
          {running ? <Square size={11} strokeWidth={2.6} aria-hidden="true" /> : <Play size={11} strokeWidth={2.6} aria-hidden="true" />}
          {label}
        </button>
      </div>
      {progress !== undefined ? <WhatsAppProgressBar label={state.text} progress={progress} /> : null}
    </div>
  );
}

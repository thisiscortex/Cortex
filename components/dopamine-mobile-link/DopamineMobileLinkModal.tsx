'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './dopamine-mobile-link.module.css';
import { LinkStatusCard } from './LinkStatusCard';
import { PairingCodeInput } from './PairingCodeInput';
import { QrScanner } from './QrScanner';
import { useDopamineMobileLink } from './useDopamineMobileLink';

type Mode = 'scan' | 'paste';

export function DopamineMobileLinkModal({ onClose }: { onClose: () => void }) {
  const t = useTranslations('dopamineMobileLink');
  const link = useDopamineMobileLink(true);
  const [mode, setMode] = useState<Mode>('scan');
  const [pairingAnother, setPairingAnother] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const dialog = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onCloseRef.current(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);

  const showStatus = !!link.status?.paired && !pairingAnother;

  const pair = async (code: string) => {
    const result = await link.pair(code, t('actionFailed'));
    if (result?.paired) {
      setPairingAnother(false);
      setNotice(t('connected'));
    } else {
      // A rejected code ends the scan; let the user try again with a fresh QR.
      setMode('paste');
    }
  };

  return (
    <AppOverlay className={styles.backdrop} role="presentation">
      <section ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="dopamine-link-title">
        <img className={styles.logo} src="/appstore-icons/dopamine-hyperliquid.png" alt="" aria-hidden="true" />
        <h2 id="dopamine-link-title">{t('title')}</h2>
        <p className={styles.muted}>{t('subtitle')}</p>

        {showStatus && link.status ? (
          <LinkStatusCard
            status={link.status}
            busy={link.busy}
            notice={notice}
            onSendTest={async () => {
              setNotice(null);
              if (await link.sendTest(t('actionFailed'))) setNotice(t('testSent'));
            }}
            onUnpair={async () => { setNotice(null); setMode('scan'); await link.unpair(t('actionFailed')); }}
            onPairAnother={() => { setNotice(null); setMode('scan'); setPairingAnother(true); }}
          />
        ) : !link.loaded ? (
          <div className={styles.loading} role="status" aria-live="polite">
            <span className={styles.spinner} aria-hidden="true" />
            <span>{t('loading')}</span>
          </div>
        ) : (
          <>
            <h3 className={styles.sectionTitle}>{t('scanTitle')}</h3>
            <p className={styles.muted}>{t('scanHint')}</p>
            {mode === 'scan'
              ? <QrScanner onCode={pair} onFailure={() => setMode('paste')} />
              : <PairingCodeInput busy={link.busy} onSubmit={pair} />}
            <div className={styles.links}>
              <button
                type="button"
                className={styles.link}
                onClick={() => { link.clearError(); setMode(mode === 'scan' ? 'paste' : 'scan'); }}
              >
                {mode === 'scan' ? t('pasteInstead') : t('useCamera')}
              </button>
            </div>
          </>
        )}

        {link.error ? <p className={styles.error} role="alert">{link.error}</p> : null}
        <p className={styles.note}>{t('note')}</p>
        <div className={styles.links}>
          <button type="button" className={styles.link} onClick={onClose}>{t('close')}</button>
        </div>
      </section>
    </AppOverlay>
  );
}

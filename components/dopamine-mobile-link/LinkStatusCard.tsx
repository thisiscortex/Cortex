'use client';

import { useTranslations } from 'next-intl';
import styles from './dopamine-mobile-link.module.css';
import type { LinkStatus } from './useDopamineMobileLink';

export function LinkStatusCard({
  status,
  busy,
  notice,
  onSendTest,
  onUnpair,
  onPairAnother,
}: {
  status: LinkStatus;
  busy: boolean;
  notice: string | null;
  onSendTest: () => void;
  onUnpair: () => void;
  onPairAnother: () => void;
}) {
  const t = useTranslations('dopamineMobileLink');
  const test = status.lastTest;
  const when = test ? new Date(test.at).toLocaleString() : '';
  return (
    <div className={styles.status}>
      <p className={styles.statusTitle}>
        {status.accountLabel ? t('pairedWith', { account: status.accountLabel }) : t('pairedUnknown')}
      </p>
      <p className={styles.muted}>
        {!test ? t('neverTested') : test.ok ? t('lastTestOk', { when }) : t('lastTestFailed', { status: test.status })}
      </p>
      {notice ? <p className={styles.success} role="status">{notice}</p> : null}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={busy} onClick={onSendTest}>
          {busy ? t('sending') : t('sendTest')}
        </button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onPairAnother}>{t('pairAnother')}</button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={onUnpair}>{t('unpair')}</button>
      </div>
      <p className={styles.muted}>{t('unpairNote')}</p>
    </div>
  );
}

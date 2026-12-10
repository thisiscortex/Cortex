'use client';

import { CheckCircle2, LogOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import accountStyles from '../messengers/whatsapp-account.module.css';
import styles from './gmail-auto-reply.module.css';

interface Props {
  /** The account the provider's Gmail connector reported, or null until it is linked. */
  account: string | null;
  /** The provider whose connector the account is linked through. */
  provider?: string | null;
  /** The connector is being asked who it is connected as. */
  pending: boolean;
  /** An error code from the last attempt. */
  failure: string | null;
  disabled: boolean;
  onRetry: () => void;
  onDisconnect: () => void;
}

const KNOWN_ERRORS = [
  'gmail_connector_unavailable', 'gmail_connector_needs_auth', 'connector_provider_unsupported', 'connector_tool_rejected',
  'gmail_disconnected', 'connector_provider_signed_out', 'connector_timeout',
];

/**
 * The connector branch of the Connection section, laid out like the Google
 * account row: who the connector is connected as and a Disconnect, or the
 * progress and error of asking it.
 */
export default function GmailConnectorSection({ account, provider, pending, failure, disabled, onRetry, onDisconnect }: Props) {
  const t = useTranslations('gmailAutoReply');
  return (
    <div className={accountStyles.section}>
      <div className={accountStyles.head}>
        <span className={accountStyles.label}>{t('connectorAccount')}</span>
        {account && (
          <button type="button" className={accountStyles.logout} disabled={disabled} onClick={onDisconnect}>
            <LogOut size={13} strokeWidth={2.3} aria-hidden="true" />{t('googleDisconnect')}
          </button>
        )}
      </div>
      {account ? (
        <div className={styles.accountLine} role="status">
          <span className={styles.accountAvatar} aria-hidden="true">{account.trim().charAt(0).toUpperCase() || 'G'}</span>
          <span className={styles.accountText}>
            <strong>{account}</strong>
            <span>{provider ? t('connectorVia', { provider: t(`provider_${provider}`) }) : t('connectorDraftsOnly')}</span>
          </span>
          <CheckCircle2 className={styles.accountCheck} size={16} aria-hidden="true" />
        </div>
      ) : pending ? (
        <p className={styles.notice} role="status">{t('connectorConnecting')}</p>
      ) : failure ? (
        <>
          <div className={`${accountStyles.status} ${accountStyles.statusError}`} role="alert">
            {t(KNOWN_ERRORS.includes(failure) ? `connectorError_${failure}` : 'connectorError_other')}
          </div>
          <button type="button" className={styles.secondary} disabled={disabled} onClick={onRetry}>{t('retry')}</button>
        </>
      ) : null}
    </div>
  );
}

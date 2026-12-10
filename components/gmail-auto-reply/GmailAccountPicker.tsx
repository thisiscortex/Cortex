'use client';

import { useTranslations } from 'next-intl';
import accountStyles from '../messengers/whatsapp-account.module.css';
import type { GmailAccountChoice, GmailProvider } from './useGmailAutoReply';
import styles from './gmail-auto-reply.module.css';

interface Props {
  choices: GmailAccountChoice[];
  disabled: boolean;
  onPick: (provider: GmailProvider) => void;
}

/** Claude and Codex answered with different mailboxes; Cortex watches one at a time. */
export default function GmailAccountPicker({ choices, disabled, onPick }: Props) {
  const t = useTranslations('gmailAutoReply');
  return (
    <div className={accountStyles.section}>
      <span className={accountStyles.label}>{t('connectorChooseTitle')}</span>
      <p className={styles.notice}>{t('connectorChooseBody')}</p>
      <div className={styles.accountChoices} role="group" aria-label={t('connectorChooseTitle')}>
        {choices.map(choice => (
          <button key={choice.provider} type="button" className={styles.accountChoice} disabled={disabled} onClick={() => onPick(choice.provider)}>
            <span className={styles.accountAvatar} aria-hidden="true">{choice.account.trim().charAt(0).toUpperCase() || 'G'}</span>
            <span className={styles.accountText}>
              <strong>{choice.account}</strong>
              <span>{t('connectorViaShort', { provider: t(`provider_${choice.provider}`) })}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

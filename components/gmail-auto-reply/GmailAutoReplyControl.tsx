'use client';

import { useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import MessengerRow from '../messengers/MessengerRow';
import GmailAutoReplySettingsModal from './GmailAutoReplySettingsModal';
import { gmailStatus } from './gmail-status';
import { GMAIL_PROVIDERS, useGmailAutoReply } from './useGmailAutoReply';
import styles from './gmail-auto-reply.module.css';

interface Props {
  /** True while the Gmail Auto-Reply add-on is installed. */
  visible: boolean;
}

/**
 * Gmail's row in the shared sidebar Auto-reply card, beside WhatsApp and
 * Telegram: on/off, the provider that classifies mail, and the gear that opens
 * the Google connection, the rules and recent replies.
 *
 * Start opens the dialog instead when something must be done first (connect
 * Google, allow sending, write a rule), so the row never offers a switch that
 * cannot work.
 */
export default function GmailAutoReplyControl({ visible }: Props) {
  const t = useTranslations('gmailAutoReply');
  const gmail = useGmailAutoReply(visible);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // True from the moment the dialog closes for Google's consent page until the
  // account is connected: the dialog then opens again on its connected state.
  const [awaitingConnect, setAwaitingConnect] = useState(false);
  const retryRef = useRef(gmail.retry);
  retryRef.current = gmail.retry;
  const { ready } = gmailStatus(gmail, t);
  const wasReady = useRef(ready);

  // Google's consent page opens in the internal browser beside the app; a
  // dialog left open would cover it, as the Settings modal does by closing.
  useEffect(() => {
    if (!settingsOpen) return;
    const close = () => { setSettingsOpen(false); setAwaitingConnect(!ready); };
    window.addEventListener('cortex:google-consent-open', close);
    return () => window.removeEventListener('cortex:google-consent-open', close);
  }, [settingsOpen, ready]);

  // Check quickly while the user is on Google's page, and give up after ten
  // minutes so an abandoned consent never reopens the dialog hours later.
  useEffect(() => {
    if (!awaitingConnect) return;
    // Reading the Google status is what re-arms Gmail once consent is granted, and the
    // section that normally does it is unmounted while the dialog is closed.
    const poll = setInterval(() => {
      void fetch('/api/google-account', { cache: 'no-store', headers: { 'x-cortex-google-account': '1' } })
        .catch(() => undefined)
        .finally(() => retryRef.current());
    }, 2_000);
    const giveUp = setTimeout(() => setAwaitingConnect(false), 10 * 60_000);
    return () => { clearInterval(poll); clearTimeout(giveUp); };
  }, [awaitingConnect]);

  useEffect(() => {
    if (ready && !wasReady.current && awaitingConnect) {
      setAwaitingConnect(false);
      setSettingsOpen(true);
    }
    wasReady.current = ready;
  }, [ready, awaitingConnect]);

  if (!visible) return null;

  const { state, rules, busy } = gmail;
  const { label, canStart, failing } = gmailStatus(gmail, t);

  const toggle = () => {
    if (!state) return;
    if (!state.enabled && !canStart) {
      setSettingsOpen(true);
      return;
    }
    void gmail.toggle(rules);
  };

  return (
    <>
      {settingsOpen && <GmailAutoReplySettingsModal gmail={gmail} onClose={() => setSettingsOpen(false)} />}
      <MessengerRow
        name="Gmail"
        state={label}
        running={state?.enabled === true}
        connected={state?.enabled === true && ready}
        busy={busy || !state}
        stopping={false}
        onToggle={toggle}
        actions={(
          <button
            className="bot-logs-btn"
            onClick={() => { setAwaitingConnect(false); setSettingsOpen(true); }}
            type="button"
            title={t('settingsTitle')}
            aria-label={t('settingsTitle')}
          >
            <Settings size={14} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
        providers={GMAIL_PROVIDERS}
        autoReplyMode={state?.provider ?? 'off'}
        onAutoReplyChange={(mode) => {
          if (mode !== 'off' && (GMAIL_PROVIDERS as readonly string[]).includes(mode)) {
            void gmail.setProvider(mode as (typeof GMAIL_PROVIDERS)[number]);
          }
        }}
        autoReplyDisabled={busy || !state}
        note={(
          <>
            {state && !state.provider && <div>{t('noteDefaultProvider')}</div>}
            {failing && <div className={styles.rowError} role="alert">{t('noteError')}</div>}
          </>
        )}
      />
    </>
  );
}

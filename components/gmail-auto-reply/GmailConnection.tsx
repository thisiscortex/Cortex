'use client';

import { Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import GoogleAccountSection from '../google-account/GoogleAccountSection';
import accountStyles from '../messengers/whatsapp-account.module.css';
import GmailAccountSection from './GmailAccountSection';
import GmailAccountPicker from './GmailAccountPicker';
import GmailConnectorSection from './GmailConnectorSection';
import GmailSourceDialog from './GmailSourceDialog';
import type { GmailAccountChoice, GmailConnectResult, GmailProvider, GmailSource } from './useGmailAutoReply';
import styles from './gmail-auto-reply.module.css';

interface Props {
  source: GmailSource;
  /** The linked account, or null while Gmail is not connected. */
  account: string | null;
  /** The provider whose Gmail connector the account is linked through. */
  provider?: string | null;
  ready: boolean;
  busy: boolean;
  /** Turns Auto-Reply off before the account goes away. */
  beforeDisconnect: () => Promise<void>;
  setSource: (source: GmailSource) => Promise<string | null>;
  /** Asks the provider's Gmail connector for its account; resolves to an error code or null. */
  connectConnector: (provider?: GmailProvider) => Promise<GmailConnectResult>;
  onChanged: () => void;
}

/**
 * Settings' Connection account area. Not connected, it is one Connect button:
 * a popup then asks how Gmail should be reached, and the chosen flow runs here.
 * Connected, it shows the account of whichever source is in use.
 */
export default function GmailConnection({ source, account, provider, ready, busy, beforeDisconnect, setSource, connectConnector, onChanged }: Props) {
  const t = useTranslations('gmailAutoReply');
  const [choosing, setChoosing] = useState(false);
  const [flow, setFlow] = useState<GmailSource | null>(null);
  const [pending, setPending] = useState(false);
  const [choices, setChoices] = useState<GmailAccountChoice[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  async function link(provider?: GmailProvider) {
    setPending(true);
    setFailure(null);
    setChoices(null);
    const result = await connectConnector(provider);
    if (!mounted.current) return;
    setFailure(result.error);
    setChoices(result.choices ?? null);
    setPending(false);
  }

  async function choose(next: GmailSource) {
    setChoosing(false);
    setFailure(null);
    const code = await setSource(next);
    if (!mounted.current) return;
    if (code) {
      setFlow(next);
      setFailure(code);
      return;
    }
    setFlow(next);
    if (next === 'connector') await link();
  }

  async function disconnectConnector() {
    await beforeDisconnect();
    await setSource('google');
    setFlow(null);
    onChanged();
  }

  if (ready && source === 'google') {
    return <GmailAccountSection account={account} beforeDisconnect={beforeDisconnect} onChanged={onChanged} />;
  }
  if (ready) {
    return <GmailConnectorSection account={account} provider={provider} pending={false} failure={null} disabled={busy}
      onRetry={() => undefined} onDisconnect={() => void disconnectConnector()} />;
  }
  if (flow === 'google' && !failure) return <div className={accountStyles.section}><GoogleAccountSection autoConnect /></div>;
  if (flow === 'connector' && choices) {
    return <GmailAccountPicker choices={choices} disabled={busy || pending} onPick={(provider) => void link(provider)} />;
  }
  if (flow === 'connector') {
    return <GmailConnectorSection account={null} pending={pending} failure={failure} disabled={busy}
      onRetry={() => void link()} onDisconnect={() => undefined} />;
  }
  return (
    <div className={accountStyles.section}>
      <span className={accountStyles.label}>{t('gmailAccount')}</span>
      <div className={styles.connectHero}>
        <span className={styles.connectMark} aria-hidden="true"><Mail size={18} /></span>
        <p className={styles.connectText}>{t('connectIdle')}</p>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => setChoosing(true)}>{t('connectorConnect')}</button>
      </div>
      {failure && <div className={`${accountStyles.status} ${accountStyles.statusError}`} role="alert">{t('requestError')}</div>}
      {choosing && <GmailSourceDialog onChoose={(next) => void choose(next)} onCancel={() => setChoosing(false)} />}
    </div>
  );
}

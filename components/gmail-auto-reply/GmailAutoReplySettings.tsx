'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import SettingsSection from '../messengers/SettingsSection';
import WhatsAppRunControl from '../messengers/WhatsAppRunControl';
import GmailConnection from './GmailConnection';
import GmailReplyResults from './GmailReplyResults';
import { gmailStatus } from './gmail-status';
import type { GmailRule, useGmailAutoReply } from './useGmailAutoReply';
import styles from './gmail-auto-reply.module.css';

interface Props {
  /** The row's hook instance: the dialog never fetches on its own. */
  gmail: ReturnType<typeof useGmailAutoReply>;
  /** Closes the dialog, e.g. when a Gmail link opens beside it. */
  onClose?: () => void;
}

/** Worker errors the dialog explains in its own words; anything else gets the generic line. */
const workerErrors = [
  'gmail_connector_unavailable', 'gmail_connector_needs_auth', 'connector_provider_signed_out', 'connector_timeout',
  'connector_failed', 'connector_send_failed', 'connector_invalid_output', 'mailbox_changed',
  'provider_signed_out', 'provider_timeout', 'provider_quota', 'provider_failed', 'sync_failed',
  'gmail_unavailable', 'network_error', 'rate_limited', 'reauthorization_required', 'gmail_access_denied',
  'gmail_send_permission_required', 'gmail_read_permission_required', 'wrong_account',
];

/**
 * The body of the Gmail settings dialog, in the WhatsApp dialog's sections:
 * Connection (status, Start/Stop, the Google account), Rules and Recent.
 */
export default function GmailAutoReplySettings({ gmail, onClose }: Props) {
  const t = useTranslations('gmailAutoReply');
  const { state, rules, hasDraft, busy, error, editRules, toggle, setSource, connect, retry } = gmail;
  const status = gmailStatus(gmail, t);

  if (!state) {
    return (
      <SettingsSection title={t('sectionConnection')}>
        <p className={styles.notice} role={error ? 'alert' : 'status'}>{t(error ? 'requestError' : 'loading')}</p>
        {error && <button type="button" className={styles.secondary} onClick={retry}>{t('retry')}</button>}
      </SettingsSection>
    );
  }

  const running = state.enabled;
  const showExample = !hasDraft && rules.length === 0;
  const visibleRules: GmailRule[] = showExample ? [{ id: 'example', text: t('sampleRule') }] : rules;
  const startBlocked = !running && !status.canStart;
  const source = state.source ?? 'google';

  return (
    <>
      <SettingsSection title={t('sectionConnection')} divided>
        <div>
          <WhatsAppRunControl
            state={status.label}
            running={running}
            busy={busy || startBlocked}
            stopping={false}
            qrWaiting={false}
            onToggle={() => { void toggle(rules); }}
            onShowQr={() => undefined}
          />
          {startBlocked && (
            <p className={styles.hint}>{t(status.ready ? 'startNeedsRule' : source === 'connector' ? 'startNeedsConnector' : 'startNeedsGoogle')}</p>
          )}
          {(error || state.error) && (
            <div className={styles.errorLine} role="alert">
              <span>{t(workerErrors.includes(state.error ?? '') && !error ? `workerError_${state.error}` : 'requestError')}</span>
              <button type="button" className={styles.secondary} onClick={retry}>{t('retry')}</button>
            </div>
          )}
        </div>
        <GmailConnection
          source={source}
          account={status.ready ? status.account : null}
          provider={state.connectorProvider ?? null}
          ready={status.ready}
          busy={busy}
          beforeDisconnect={async () => { if (state.enabled) await toggle(rules); }}
          setSource={setSource}
          connectConnector={connect}
          onChanged={retry}
        />
      </SettingsSection>

      <SettingsSection title={t('sectionRules')} description={t('sendHint')}>
        <div className={styles.rules}>
          {visibleRules.map((rule, index) => (
            <div className={styles.rule} key={rule.id}>
              <label>
                <span className={styles.ruleLabel}>{t('rule', { number: String(index + 1) })}</span>
                <textarea rows={3} maxLength={26_000} value={rule.text} disabled={busy}
                  placeholder={t('rulePrompt')}
                  onChange={event => editRules(visibleRules.map(item =>
                    item.id === rule.id ? { ...item, text: event.target.value } : item))} />
              </label>
              {visibleRules.length > 1 && (
                <button type="button" className={styles.remove} aria-label={t('remove', { number: String(index + 1) })}
                  disabled={busy} onClick={() => editRules(visibleRules.filter(item => item.id !== rule.id))}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          <button type="button" className={styles.add} disabled={busy || visibleRules.length >= 20}
            onClick={() => editRules([...visibleRules, { id: crypto.randomUUID(), text: '' }])}>
            <Plus size={14} aria-hidden="true" />{t('add')}
          </button>
        </div>
      </SettingsSection>

      <SettingsSection title={t('activity')}>
        <GmailReplyResults rows={state.activity} account={state.account ?? status.account} onOpenThread={onClose} />
      </SettingsSection>
    </>
  );
}

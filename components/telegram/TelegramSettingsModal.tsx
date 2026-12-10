'use client';

import AutoReplySettings from '../messengers/AutoReplySettings';
import SettingsSection from '../messengers/SettingsSection';
import { useState } from 'react';
import { Pencil, RefreshCw, X } from 'lucide-react';
import { openExternalUrl } from '@/lib/browser-actions';
import { AppOverlay } from '../NativeViewOcclusion';
import type { TelegramCredentialsView } from './useTelegramBotState';
import styles from './telegram.module.css';
import { useTranslations } from 'next-intl';

const MY_TELEGRAM_URL = 'https://my.telegram.org';

interface Props {
  credentials: TelegramCredentialsView | null;
  error: string;
  personaDraft: string;
  personaSaving: boolean;
  personaSaved: boolean;
  logs: string;
  logsLoading: boolean;
  onPersonaChange: (value: string) => void;
  onPersonaBlur: () => void;
  onSaveCredentials: (apiId: string, apiHash: string) => Promise<boolean>;
  onUnlink: (revokeCredentials: boolean) => void;
  onRefreshLogs: () => void;
  onClose: () => void;
}

/**
 * Telegram's settings: the owner's my.telegram.org application credentials, the
 * reply persona, and the sidecar logs.
 *
 * api_hash is write-only by design — the route never returns it, so the field
 * stays blank once configured and an empty submit keeps the stored value. Once
 * an application is saved the form collapses to one line, because after setup
 * the persona and the logs are what people actually come here for.
 */
export default function TelegramSettingsModal({
  credentials,
  error,
  personaDraft,
  personaSaving,
  personaSaved,
  logs,
  logsLoading,
  onPersonaChange,
  onPersonaBlur,
  onSaveCredentials,
  onUnlink,
  onRefreshLogs,
  onClose,
}: Props) {
  const t = useTranslations('telegram');
  const [apiId, setApiId] = useState(credentials?.apiId ? String(credentials.apiId) : '');
  const [apiHash, setApiHash] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedCredentials, setSavedCredentials] = useState(false);
  // Expanded whenever there is nothing stored yet; otherwise on request.
  const [editing, setEditing] = useState(!credentials?.configured);

  const configured = credentials?.configured === true;
  const linked = credentials?.linked === true;

  const save = async () => {
    setSaving(true);
    const ok = await onSaveCredentials(apiId, apiHash);
    setSaving(false);
    setSavedCredentials(ok);
    if (ok) {
      setApiHash('');
      setEditing(false);
    }
  };

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="webhook-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('modalAria')}
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">{t('modalTitle')}</div>
            <div className="webhook-modal-subtitle">{t('modalSubtitle')}</div>
          </div>
          <div className="bot-actions">
            <span className={`${styles.badge} ${linked ? styles.badgeLinked : styles.badgeIdle}`}>
              {linked ? t('badgeLinked') : configured ? t('badgeNotLinked') : t('badgeSetupNeeded')}
            </span>
            <button className="webhook-modal-close" onClick={onClose} type="button" aria-label={t('btnClose')}>
              <X size={15} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </div>

        <SettingsSection title={t('appLabel')}>
          <div className="control-row stacked">

            {configured && !editing ? (
              <div className={styles.summary}>
                <span className={styles.summaryText}>
                  {t('appSummary', { apiId: credentials?.apiId ?? '' })}
                </span>
                <button
                  type="button"
                  className={`bot-logs-btn ${styles.rowEnd}`}
                  onClick={() => setEditing(true)}
                  title={t('btnChangeApp')}
                  aria-label={t('btnChangeApp')}
                >
                  <Pencil size={13} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            ) : (
              <>
                <div className={styles.hint}>
                  {t('hintCreateAt')}{' '}
                  <button
                    type="button"
                    className={styles.link}
                    onClick={() => void openExternalUrl(MY_TELEGRAM_URL)}
                  >
                    my.telegram.org
                  </button>{' '}
                  {t('hintRest')} {/*
                  */}
                </div>
                <div className={styles.credentialGrid}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>{t('apiIdLabel')}</span>
                    <input
                      className={styles.input}
                      type="text"
                      inputMode="numeric"
                      value={apiId}
                      placeholder="1234567"
                      onChange={(e) => { setApiId(e.target.value); setSavedCredentials(false); }}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>{t('apiHashLabel')}</span>
                    <input
                      className={styles.input}
                      type="password"
                      autoComplete="off"
                      value={apiHash}
                      placeholder={credentials?.apiHashConfigured
                        ? t('apiHashSaved')
                        : t('apiHashPlaceholder')}
                      onChange={(e) => { setApiHash(e.target.value); setSavedCredentials(false); }}
                    />
                  </label>
                </div>
                <div className={styles.row}>
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonPrimary}`}
                    disabled={saving || !apiId}
                    onClick={() => void save()}
                  >
                    {saving ? t('btnSaving') : t('btnSave')}
                  </button>
                  {configured && (
                    <button type="button" className={styles.button} onClick={() => setEditing(false)}>
                      {t('btnCancel')}
                    </button>
                  )}
                </div>
              </>
            )}

            {(error || savedCredentials || (configured && !linked)) && (
              <div className={error ? styles.error : styles.status}>
                {error
                  ? error
                  : savedCredentials
                    ? t('statusSaved')
                    : t('statusNeedsScan')}
              </div>
            )}

            {linked && (
              <div className={styles.row}>
                <button type="button" className={styles.button} onClick={() => onUnlink(false)}>
                  {t('btnUnlink')}
                </button>
                <span className={styles.status}>{t('unlinkHint')}</span>
              </div>
            )}
          </div>
        </SettingsSection>

        <AutoReplySettings
          platform="telegram"
          persona={(
            <div className="control-row stacked">
              <textarea
                className="whatsapp-persona-input"
                value={personaDraft}
                placeholder={t('personaPlaceholder')}
                aria-label={t('personaLabel')}
                rows={4}
                maxLength={4000}
                onChange={(e) => onPersonaChange(e.target.value)}
                onBlur={onPersonaBlur}
              />
              <div className="whatsapp-persona-status">
                {personaSaving ? t('btnSaving') : personaSaved ? t('personaSavedStatus') : ''}
              </div>
            </div>
          )}
        />

        <SettingsSection
          title={t('logsLabel')}
          action={(
            <button
              className="bot-logs-btn"
              onClick={onRefreshLogs}
              type="button"
              title={t('logsRefreshAria')}
              aria-label={t('logsRefreshAria')}
              disabled={logsLoading}
            >
              <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
            </button>
          )}
        >
          {logsLoading && !logs ? (
            <div className={styles.logsEmpty}>{t('logsLoading')}</div>
          ) : logs ? (
            <pre className="bot-logs-output">{logs}</pre>
          ) : (
            <div className={styles.logsEmpty}>{t('logsEmpty')}</div>
          )}
        </SettingsSection>
      </div>
    </AppOverlay>
  );
}

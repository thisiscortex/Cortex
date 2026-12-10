'use client';

import { useState } from 'react';
import { QrCode, Settings } from 'lucide-react';
import MessengerRow from '../messengers/MessengerRow';
import TelegramPasswordPrompt from './TelegramPasswordPrompt';
import TelegramQrOverlay from './TelegramQrOverlay';
import TelegramSettingsModal from './TelegramSettingsModal';
import { TELEGRAM_STATE_LABEL, useTelegramBotState } from './useTelegramBotState';
import styles from './telegram.module.css';
import { useTranslations } from 'next-intl';

interface Props {
  /** Gated by the App Store add-on flag and the View menu toggle. */
  visible: boolean;
}

/**
 * Telegram's row inside the shared Auto-reply card, plus the overlays it owns
 * (QR, two-step password, settings).
 *
 * Kept separate from BotControl's WhatsApp row because the two sidecars have
 * independent lifecycles — and because BotControl is already over the component
 * budget and slated for decomposition.
 */
export default function TelegramBotControl({ visible }: Props) {
  const t = useTranslations('telegram');
  const telegram = useTelegramBotState(visible);
  const [settingsOpen, setSettingsOpen] = useState(false);

  if (!visible) return null;

  const label = TELEGRAM_STATE_LABEL[telegram.state];
  const needsCredentials = telegram.credentials ? !telegram.credentials.configured : false;

  return (
    <>
      {telegram.showQr && (
        <TelegramQrOverlay
          qrDataUrl={telegram.qrDataUrl}
          onDismiss={() => telegram.setShowQr(false)}
        />
      )}

      {telegram.state === 'password' && (
        <TelegramPasswordPrompt
          hint={telegram.passwordHint}
          error={telegram.error}
          onSubmit={telegram.submitPassword}
          onCancel={() => { /* the sidecar keeps waiting; reopening is automatic */ }}
        />
      )}

      {settingsOpen && (
        <TelegramSettingsModal
          credentials={telegram.credentials}
          error={telegram.error}
          personaDraft={telegram.personaDraft}
          personaSaving={telegram.personaSaving}
          personaSaved={telegram.personaSaved}
          logs={telegram.logs}
          logsLoading={telegram.logsLoading}
          onPersonaChange={(value) => { telegram.setPersonaDraft(value); telegram.setPersonaSaved(false); }}
          onPersonaBlur={telegram.savePersona}
          onSaveCredentials={telegram.saveCredentials}
          onUnlink={telegram.unlink}
          onRefreshLogs={() => void telegram.refreshLogs()}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <MessengerRow
        name="Telegram"
        state={label}
        running={telegram.running}
        connected={telegram.state === 'ready'}
        busy={telegram.actioning}
        stopping={telegram.state === 'stopping'}
        onToggle={() => void telegram.toggle()}
        stateAction={telegram.state === 'qr' ? (
          <button className="qr-show-btn" onClick={() => telegram.setShowQr(true)}>
            <QrCode size={13} strokeWidth={2.3} aria-hidden="true" />
            {t('btnShowQr')}
          </button>
        ) : null}
        actions={(
          <button
            className="bot-logs-btn"
            onClick={() => { setSettingsOpen(true); void telegram.refreshLogs(); }}
            type="button"
            title={t('settingsTitle')}
            aria-label={t('settingsAria')}
          >
            <Settings size={14} strokeWidth={2.2} aria-hidden="true" />
          </button>
        )}
        autoReplyMode={telegram.autoReplyMode}
        onAutoReplyChange={(mode) => { if (mode === 'off' || mode === 'claude' || mode === 'codex') void telegram.setAutoReply(mode); }}
        autoReplyDisabled={telegram.savingReply || !telegram.running}
        note={(
          <>
            {needsCredentials && <div>{t('noteNeedsCreds')}</div>}
            {telegram.error ? <div className={styles.error}>{telegram.error}</div> : null}
            {/* One line only: this card shares a narrow column with the session
                list. What the add-on does with the account is stated in full on
                the App Store listing, at the point of install. */}
            <div>{t('noteDirectOnly')}</div>
          </>
        )}
      />
    </>
  );
}

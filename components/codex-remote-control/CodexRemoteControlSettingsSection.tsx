'use client';

import { useTranslations } from 'next-intl';
import { QrCode, Smartphone } from 'lucide-react';
import type { CodexRemoteControlErrorCode, CodexRemoteControlPhase } from '@/lib/codex-remote-control/types';
import { SettingSwitch } from '../task-notifications/SettingSwitch';
import claudeStyles from '../claude-remote-control/remote-control-settings.module.css';
import CodexPairedDevices from './CodexPairedDevices';
import CodexPairingCallout from './CodexPairingCallout';
import { useCodexRemoteControlState } from './useCodexRemoteControlState';
import styles from './codex-remote-control.module.css';

type Tone = 'ok' | 'warn' | 'danger' | 'muted';

const PHASE_TONE: Record<CodexRemoteControlPhase, Tone> = {
  connected: 'ok',
  connecting: 'warn',
  error: 'danger',
  off: 'muted',
};

const PHASE_LABEL: Record<CodexRemoteControlPhase, string> = {
  connected: 'statusConnected',
  connecting: 'statusConnecting',
  error: 'statusError',
  off: 'statusOff',
};

const ERROR_HINT: Record<CodexRemoteControlErrorCode, string> = {
  codex_not_installed: 'errorNotInstalled',
  command_failed: 'errorCommand',
  socket_unavailable: 'errorSocket',
  remote_errored: 'errorRemote',
};

/**
 * Settings → Codex Remote Control: run the Codex CLI's daemon with remote
 * control so the ChatGPT app can pair with this machine and drive its Codex
 * threads.
 */
export default function CodexRemoteControlSettingsSection() {
  const t = useTranslations('codexRemoteControl');
  const { status, pairing, justPaired, busy, error, setEnabled, startPairing, cancelPairing, revoke } = useCodexRemoteControlState();

  if (!status) return null;
  const { phase } = status;
  const tone = PHASE_TONE[phase];
  const versionDrift = !!status.cliVersion && !!status.daemonVersion && status.cliVersion !== status.daemonVersion;

  return <section className={`about-voice-section ${claudeStyles.section}`} aria-label={t('sectionLabel')}>
    <header className={claudeStyles.header}>
      <span className={`${claudeStyles.headerIcon} ${claudeStyles[`tone_${tone}`]}`} aria-hidden="true"><Smartphone size={16} strokeWidth={2.2} /></span>
      <div className={claudeStyles.headerText}>
        <div className="about-voice-title">{t('sectionTitle')}</div>
        <div className="about-voice-note">{t('sectionNote')}</div>
      </div>
      <span role="status" className={`${claudeStyles.statusPill} ${claudeStyles[`tone_${tone}`]}`}>
        <span className={claudeStyles.statusDot} aria-hidden="true" />{t(PHASE_LABEL[phase])}
      </span>
      <SettingSwitch label={t('enable')} checked={status.enabled} disabled={busy} onChange={(enabled) => void setEnabled(enabled)} />
    </header>

    {phase === 'connected' ? (
      <div className={`${claudeStyles.callout} ${claudeStyles.tone_ok}`}>
        <p>{t('connectedNotice', { name: status.serverName ?? '' })}</p>
        {!pairing?.manualPairingCode ? (
          <button type="button" className={claudeStyles.primaryButton} disabled={busy} onClick={() => void startPairing()}>
            <QrCode size={12} strokeWidth={2.4} aria-hidden="true" />{t('pairDevice')}
          </button>
        ) : null}
      </div>
    ) : null}

    {pairing?.manualPairingCode ? <CodexPairingCallout pairing={pairing} busy={busy} onCancel={() => void cancelPairing()} /> : null}
    {justPaired ? <p role="status" className={styles.paired}>{t('pairedNotice')}</p> : null}

    {phase === 'error' && status.errorCode ? (
      <div className={`${claudeStyles.callout} ${claudeStyles.tone_danger}`} role="alert">
        <p>{t(ERROR_HINT[status.errorCode])}{status.error ? ` (${status.error})` : ''}</p>
      </div>
    ) : null}

    {status.environmentId && status.enabled ? (
      <div className={claudeStyles.group}>
        <div className={claudeStyles.groupTitle}>{t('devices')}</div>
        <CodexPairedDevices clients={status.clients} busy={busy} onRevoke={(clientId) => void revoke(clientId)} />
      </div>
    ) : null}

    <p className={claudeStyles.hint}>{t('scopeHint')}</p>
    {versionDrift ? <p className={claudeStyles.hint}>{t('versionDrift', { cli: status.cliVersion!, daemon: status.daemonVersion! })}</p> : null}
    {error ? <p role="alert" className={claudeStyles.error}>{error}</p> : null}
  </section>;
}

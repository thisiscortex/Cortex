'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink, MonitorSmartphone } from 'lucide-react';
import { openExternalUrl } from '@/lib/browser-actions';
import type { RemoteControlErrorCode, SessionRemoteControlPhase } from '@/lib/claude-remote-control/types';
import { SettingSwitch } from '../task-notifications/SettingSwitch';
import { useSessionRemoteControl, type SessionRemoteControlTarget } from './useSessionRemoteControl';
import styles from './remote-control-session.module.css';

const PHASE_LABEL: Record<SessionRemoteControlPhase, string> = {
  off: 'sessionOff',
  connecting: 'sessionConnecting',
  active: 'sessionActive',
  awaiting_confirmation: 'statusAwaiting',
  stopping: 'sessionStopping',
  error: 'statusError',
};

const ERROR_HINT: Record<RemoteControlErrorCode, string> = {
  not_logged_in: 'errorNotLoggedIn',
  subscription_required: 'errorSubscription',
  claude_not_installed: 'errorNotInstalled',
  directory_missing: 'errorDirectory',
  pty_unavailable: 'errorPty',
  declined: 'errorDeclined',
  exited: 'sessionErrorExited',
};

/**
 * Header switch that shares this Claude session to claude.ai/code and the
 * Claude mobile app, like Claude Desktop's per-session Remote Control switch.
 */
export function RemoteControlSessionButton({ target }: { target: SessionRemoteControlTarget }) {
  const t = useTranslations('claudeRemoteControl');
  const { status, busy, error, setEnabled, answer } = useSessionRemoteControl(target);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setOpen(false); }, [target.sessionId]);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const phase = status?.phase ?? 'off';
  const on = phase === 'connecting' || phase === 'active' || phase === 'awaiting_confirmation';
  const tone = phase === 'active' ? styles.toneOk : phase === 'error' ? styles.toneDanger : on ? styles.toneWarn : '';

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        className={`browser-quick-btn${open || on ? ' active' : ''} ${styles.trigger} ${tone}`}
        onClick={() => setOpen((value) => !value)}
        aria-label={t('sessionToggle')}
        aria-expanded={open}
        title={`${t('sessionToggle')} · ${t(PHASE_LABEL[phase])}`}
      >
        <MonitorSmartphone className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
        {on ? <span className={styles.dot} aria-hidden="true" /> : null}
      </button>
      {open ? (
        <div className={styles.popover} role="dialog" aria-label={t('sessionToggle')}>
          <div className={styles.row}>
            <span className={styles.rowIcon} aria-hidden="true"><MonitorSmartphone size={15} strokeWidth={2.2} /></span>
            <span className={styles.rowText}>
              <span className={styles.rowTitle}>{t('sessionToggle')}</span>
              <span className={`${styles.rowStatus} ${tone}`}>{t(PHASE_LABEL[phase])}</span>
            </span>
            <SettingSwitch
              label={t('sessionToggle')}
              checked={on}
              disabled={busy || phase === 'stopping'}
              onChange={(checked) => void setEnabled(checked)}
            />
          </div>
          <p className={styles.hint}>{t('sessionHint')}</p>

          {phase === 'active' && status?.sessionUrl ? (
            <button type="button" className={styles.primary} onClick={() => void openExternalUrl(status.sessionUrl!)}>
              <ExternalLink size={12} strokeWidth={2.4} aria-hidden="true" />{t('sessionOpen')}
            </button>
          ) : null}

          {phase === 'awaiting_confirmation' && status?.prompt ? (
            <div className={styles.question} role="alertdialog" aria-label={t('confirmTitle')}>
              <strong>{t('confirmTitle')}</strong>
              <pre>{status.prompt.join('\n')}</pre>
              <div className={styles.actions}>
                <button type="button" className={styles.primary} disabled={busy} onClick={() => void answer(true)}>{t('confirmYes')}</button>
                <button type="button" className={styles.secondary} disabled={busy} onClick={() => void answer(false)}>{t('confirmNo')}</button>
              </div>
            </div>
          ) : null}

          {phase === 'error' && status?.errorCode ? (
            <p className={styles.error} role="alert">
              {t(ERROR_HINT[status.errorCode])}
              {status.error ? <span className={styles.detail}>{status.error}</span> : null}
            </p>
          ) : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          {(phase === 'connecting' || phase === 'error') && status?.log.length ? (
            <details className={styles.log}>
              <summary>{t('showLog')}</summary>
              <pre>{status.log.join('\n')}</pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default RemoteControlSessionButton;

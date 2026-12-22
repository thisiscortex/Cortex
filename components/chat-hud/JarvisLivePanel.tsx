'use client';

import { useTranslations } from 'next-intl';
import { MonitorUp, Square } from 'lucide-react';
import type { JarvisLive } from './useJarvisLive';
import styles from './JarvisLivePanel.module.css';

const STOP_SHORTCUT = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘⌥.' : 'Ctrl+Alt+.';

/** Start, stop and status of a Jarvis Live call (experimental). */
export default function JarvisLivePanel({ live }: { live: JarvisLive }) {
  const t = useTranslations('chatHud');
  const { phase, tool, notice, autoApprove, setAutoApprove, enable, disable, start, stop } = live;
  if (phase === 'hidden') return null;

  const busy = phase === 'settingUp' || phase === 'connecting';
  const toolName = (name?: string) => (name ?? '').replace(/_/g, ' ');
  const status = phase === 'settingUp' ? t('liveSettingUp')
    : phase === 'connecting' ? t('liveConnecting')
      : phase === 'live' ? (tool ? t('liveActing', { tool: toolName(tool) }) : t('liveListening'))
        : null;

  return (
    <div className={`${styles.panel}${phase === 'live' ? ` ${styles.live}` : ''}`} role="status" aria-live="polite">
      <div className={styles.row}>
        <MonitorUp size={14} aria-hidden="true" />
        <span className={styles.title}>{t('jarvisLive')}</span>
        {status && <span className={styles.status}>{status}</span>}
        <span className={styles.actions}>
          {phase === 'off' && <button type="button" className={styles.primary} onClick={enable}>{t('liveTurnOn')}</button>}
          {phase === 'ready' && (
            <>
              <button type="button" className={styles.quiet} onClick={disable}>{t('liveTurnOff')}</button>
              <button type="button" className={styles.primary} onClick={start}>{t('liveStart')}</button>
            </>
          )}
          {(phase === 'live' || busy) && (
            <button type="button" className={styles.stop} onClick={stop} disabled={busy}>
              <Square size={11} aria-hidden="true" />{t('liveStop')}
            </button>
          )}
        </span>
      </div>
      {phase === 'off' && (
        <label className={styles.option}>
          <input type="checkbox" checked={autoApprove} onChange={(event) => setAutoApprove(event.target.checked)} />
          {t('liveAutoApprove')}
        </label>
      )}
      {phase === 'off' && autoApprove && <p className={styles.notice}>{t('liveAutoApproveHint')}</p>}
      {phase === 'live' && <p className={styles.hint}>{t('liveStopHint', { shortcut: STOP_SHORTCUT })}</p>}
      {notice && (
        <p className={styles.notice}>
          {notice.kind === 'error' ? notice.message
            : notice.kind === 'approval' ? t('liveApproval', { tool: toolName(notice.tool) })
              : notice.kind === 'controlLost' ? t('liveControlLost') : t('liveControlStopped')}
        </p>
      )}
    </div>
  );
}

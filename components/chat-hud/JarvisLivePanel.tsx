'use client';

import { useTranslations } from 'next-intl';
import { Square } from 'lucide-react';
import type { JarvisLive } from './useJarvisLive';
import styles from './JarvisLivePanel.module.css';

const STOP_SHORTCUT = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘⌥.' : 'Ctrl+Alt+.';

/** Start, stop and status of a Jarvis Live call (experimental). */
export default function JarvisLivePanel({ live }: { live: JarvisLive }) {
  const t = useTranslations('chatHud');
  const { phase, tool, notice, autoApprove, configureAutoApprove, enable, disable, start, stop } = live;
  if (phase === 'hidden') return null;

  const busy = phase === 'settingUp' || phase === 'connecting';
  const toolName = (name?: string) => (name ?? '').replace(/_/g, ' ');
  const status = phase === 'settingUp' ? t('liveSettingUp')
    : phase === 'connecting' ? t('liveConnecting')
      : phase === 'live' ? (tool ? t('liveActing', { tool: toolName(tool) }) : t('liveListening'))
        : null;

  return (
    <div className={styles.inline} role="status" aria-live="polite">
      {status && <span className={styles.status} title={phase === 'live' ? t('liveStopHint', { shortcut: STOP_SHORTCUT }) : undefined}>{status}</span>}
      <span className={styles.actions}>
        {phase === 'off' && <button type="button" className={styles.primary} onClick={enable}>{t('liveTurnOn')}</button>}
        {phase === 'ready' && (
          <>
            <button type="button" className={styles.quiet} onClick={disable}>{t('liveTurnOff')}</button>
            <button type="button" className={styles.primary} onClick={start}>{autoApprove ? t('liveStart') : t('liveStartVision')}</button>
          </>
        )}
        {(phase === 'live' || busy) && (
          <button type="button" className={styles.stop} onClick={stop} disabled={busy} title={t('liveStopHint', { shortcut: STOP_SHORTCUT })}>
            <Square size={11} aria-hidden="true" />{t('liveStop')}
          </button>
        )}
      </span>
      {(phase === 'off' || phase === 'ready') && (
        <label className={styles.option}>
          <input type="checkbox" checked={autoApprove} onChange={(event) => void configureAutoApprove(event.target.checked)} />
          {t('liveAutoApprove')}
        </label>
      )}
      {(phase === 'off' || phase === 'ready') && <p className={styles.notice}>{autoApprove ? t('liveAutoApproveHint') : t('liveVisionOnly')}</p>}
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

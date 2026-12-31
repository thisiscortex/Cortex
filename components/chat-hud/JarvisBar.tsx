'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Mic, MonitorDot, MousePointerClick, Power, ShieldCheck, ShieldOff, Square, X } from 'lucide-react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';
import { JarvisModeBadge } from '@/components/chat/composites/JarvisModeBadge';
import type { JarvisLive } from './useJarvisLive';
import styles from './JarvisBar.module.css';

const STOP_SHORTCUT = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘⌥.' : 'Ctrl+Alt+.';

/**
 * The one toolbar, at the bottom of the HUD: what Jarvis is doing, the message
 * field between calls, and the call controls.
 */
export default function JarvisBar({ live, composer, onClose, closing }: {
  live: JarvisLive;
  /** The message field, between calls; during a call the bar names Jarvis and its state instead. */
  composer: ReactNode;
  onClose: () => void;
  closing: boolean;
}) {
  const t = useTranslations('chatHud');
  const { phase, tool, autoApprove, configureAutoApprove, blockCortex, configureBlockCortex, disable, start, stop } = live;
  const inCall = phase === 'live' || phase === 'connecting';
  const status = phase === 'connecting' ? t('liveConnecting')
    : phase === 'turningOff' ? t('liveTurningOff')
      : tool ? t('liveActing', { tool: tool.replace(/_/g, ' ') }) : t('liveListening');

  return (
    <div className={`${styles.bar}${phase === 'live' ? ` ${styles.live}` : ''}`} role="status" aria-live="polite" data-jarvis-drag>
      {/* While a call is up the screen is being sent: say so in red. */}
      {phase === 'live'
        ? <button type="button" className={styles.onAir} onClick={() => void getChatHudWindowBridge()?.setCollapsed?.(true)} title={`${t('liveScreenShared')} · ${t('liveHideHud')}`} aria-label={t('liveHideHud')}><MonitorDot size={14} aria-hidden="true" /></button>
        : <span className={phase === 'connecting' || phase === 'turningOff' ? styles.spinner : styles.dot} aria-hidden="true" />}
      {composer ?? (
        <span className={styles.title}>
          <JarvisModeBadge mode="live" />
          {(inCall || phase === 'turningOff') && <span>{status}</span>}
        </span>
      )}
      {(phase === 'ready' || phase === 'live') && (
        <button type="button" className={`${styles.icon}${blockCortex ? ` ${styles.on}` : ''}`} onClick={() => void configureBlockCortex(!blockCortex)} aria-pressed={blockCortex} aria-label={t('liveBlockCortex')} title={t(blockCortex ? 'liveBlockCortexOn' : 'liveBlockCortexOff')}>
          {blockCortex ? <ShieldCheck size={14} aria-hidden="true" /> : <ShieldOff size={14} aria-hidden="true" />}
        </button>
      )}
      {phase === 'ready' && (
        <>
          {/* Off means the next call can see and talk but not click or type. */}
          <button type="button" className={`${styles.icon}${autoApprove ? ` ${styles.on}` : ''}`} onClick={() => void configureAutoApprove(!autoApprove)} aria-pressed={autoApprove} aria-label={t('liveAutoApprove')} title={autoApprove ? t('liveAutoApproveHint') : t('liveVisionOnly')}><MousePointerClick size={14} aria-hidden="true" /></button>
          <button type="button" className={styles.icon} onClick={disable} aria-label={t('liveTurnOff')} title={t('liveTurnOff')}><Power size={14} aria-hidden="true" /></button>
          <button type="button" className={styles.start} onClick={start}><Mic size={13} aria-hidden="true" />{autoApprove ? t('liveStart') : t('liveStartVision')}</button>
        </>
      )}
      {inCall && (
        <button type="button" className={styles.stop} onClick={stop} disabled={phase === 'connecting'} title={t('liveStopHint', { shortcut: STOP_SHORTCUT })}>
          <Square size={11} aria-hidden="true" />{t('liveStop')}
        </button>
      )}
      <button type="button" className={styles.icon} onClick={onClose} disabled={closing} aria-label={t('closeJarvis')} title={t('closeJarvis')}>
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

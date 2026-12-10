'use client';

import type { ReactNode } from 'react';
import { Play, Square } from 'lucide-react';
import { UNATTENDED_PROVIDERS, providerControlLabel, providerMark } from '../session-workspace/providerInfo';
import type { Provider } from '../session-workspace/types';
import { useMessengerStatusReporter } from './MessengerAutoReplySection';
import styles from './messengers.module.css';
import { useTranslations } from 'next-intl';
import { isWhatsAppAgentProvider, whatsappAgentProviderLabel } from '@/lib/messengers/providers';

export type MessengerAutoReplyMode = 'off' | Provider;

interface Props {
  /** "WhatsApp", "Telegram" — the messenger, not the product name. */
  name: string;
  /** Human-readable connection state, with the colour it is shown in. */
  state: { text: string; color: string };
  running: boolean;
  /** Linked and answering, as opposed to merely started (loading, QR, …). The
   *  section header summarises the card with this while it is collapsed. */
  connected: boolean;
  /** True while a start/stop is in flight, or the sidecar is still stopping. */
  busy: boolean;
  stopping: boolean;
  onToggle: () => void;
  /** Icon buttons shown before the start/stop control (settings, and whatever
   *  else is specific to this messenger). */
  actions?: ReactNode;
  /** Rendered next to the state text — e.g. WhatsApp's "Show QR". */
  stateAction?: ReactNode;
  autoReplyMode: MessengerAutoReplyMode;
  onAutoReplyChange: (mode: MessengerAutoReplyMode) => void;
  autoReplyDisabled: boolean;
  /** Providers offered in the selector; defaults to the unattended ones.
   *  Gmail classifies mail with headless inference (Claude, Codex, Grok). */
  providers?: readonly Provider[];
  /** One short line under the row, for anything messenger-specific. */
  note?: ReactNode;
}

/**
 * One messenger inside the shared Auto-reply card: its connection state, its
 * start/stop control, and the provider that answers for it.
 *
 * Each messenger keeps its own provider selector on purpose — a session is
 * pinned to the provider that created it, per messenger, so a single shared
 * selector would misrepresent what the sidecars actually do.
 */
export default function MessengerRow({
  name,
  state,
  running,
  connected,
  busy,
  stopping,
  onToggle,
  actions,
  stateAction,
  autoReplyMode,
  onAutoReplyChange,
  autoReplyDisabled,
  providers = UNATTENDED_PROVIDERS,
  note,
}: Props) {
  const t = useTranslations('messengers');
  useMessengerStatusReporter(name, { running, connected });

  const actionLabel = busy
    ? t('actionWorking')
    : stopping
      ? t('actionStoppingName', { name })
      : running ? t('actionStopName', { name }) : t('actionStartName', { name });

  return (
    <div className={styles.row}>
      <div className="control-section-top">
        <div className="control-copy">
          <div className="control-title">{name}</div>
          <div className="control-state" style={{ color: state.color }}>
            <span className="control-state-text">{state.text}</span>
            {stateAction}
          </div>
        </div>
        <div className="bot-actions">
          {actions}
          {/* The label collapses away in a narrow sidebar (container query on
              .control-section), so the icon always renders and aria-label
              carries the name once the word is hidden. */}
          <button
            className={`bot-btn${running ? ' stop' : ' start'}`}
            disabled={busy || stopping}
            onClick={onToggle}
            aria-label={actionLabel}
          >
            {running
              ? <Square size={12} strokeWidth={2.5} aria-hidden="true" />
              : <Play size={13} strokeWidth={2.4} aria-hidden="true" />}
            <span className="bot-btn-label">
              {busy ? '…' : stopping ? t('actionStopping') : running ? t('actionStop') : t('actionStart')}
            </span>
          </button>
        </div>
      </div>

      <div
        className={`auto-reply-selector ${styles.selector}`}
        role="radiogroup"
        aria-label={t('autoReplyProviderAria', { name })}
      >
        {providers.filter((mode) => mode !== 'local').map((mode) => (
          <button
            key={mode}
            type="button"
            className={autoReplyMode === mode ? 'active' : ''}
            disabled={autoReplyDisabled}
            title={isWhatsAppAgentProvider(mode) ? whatsappAgentProviderLabel(mode) : providerControlLabel(mode)}
            aria-label={isWhatsAppAgentProvider(mode) ? whatsappAgentProviderLabel(mode) : providerControlLabel(mode)}
            onClick={() => onAutoReplyChange(mode)}
          >
            {providerMark(mode)}
          </button>
        ))}
      </div>

      {note ? <div className={styles.note}>{note}</div> : null}
    </div>
  );
}

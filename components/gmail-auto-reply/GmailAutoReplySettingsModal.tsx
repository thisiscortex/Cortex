'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../NativeViewOcclusion';
import messengerStyles from '../messengers/messengers.module.css';
import GmailAutoReplySettings from './GmailAutoReplySettings';
import type { useGmailAutoReply } from './useGmailAutoReply';

interface Props {
  gmail: ReturnType<typeof useGmailAutoReply>;
  onClose: () => void;
}

/** Gmail's settings dialog, opened from the gear on its Auto-reply row. */
export default function GmailAutoReplySettingsModal({ gmail, onClose }: Props) {
  const t = useTranslations('gmailAutoReply');
  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div
        className={`webhook-modal ${messengerStyles.settingsModal}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('modalTitle')}
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">{t('modalTitle')}</div>
            <div className="webhook-modal-subtitle">{t('modalSubtitle')}</div>
          </div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label={t('close')}>
            <X size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
        <GmailAutoReplySettings gmail={gmail} onClose={onClose} />
      </div>
    </AppOverlay>
  );
}

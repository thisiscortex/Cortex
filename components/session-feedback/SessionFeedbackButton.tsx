'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MessageSquareWarning } from 'lucide-react';
import { SessionFeedbackDialog } from './SessionFeedbackDialog';
import type { SessionFeedbackTarget } from './types';

/** Session header (More menu) entry that opens the Send feedback dialog. */
export function SessionFeedbackButton({ target }: { target: SessionFeedbackTarget }) {
  const t = useTranslations('sessionFeedback');
  const [open, setOpen] = useState(false);

  // A dialog opened for one session must not send another session's transcript.
  useEffect(() => { setOpen(false); }, [target.sessionId]);

  return (
    <>
      <button
        type="button"
        className="browser-quick-btn"
        onClick={() => setOpen(true)}
        aria-label={t('title')}
        title={t('title')}
      >
        <MessageSquareWarning className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {open ? <SessionFeedbackDialog target={target} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export default SessionFeedbackButton;

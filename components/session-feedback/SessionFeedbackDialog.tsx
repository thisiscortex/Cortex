'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import type { SessionFeedbackTarget } from './types';
import styles from './session-feedback.module.css';

const MAX_DESCRIPTION_CHARS = 5_000;

type Phase = 'editing' | 'sending' | 'sent';

/**
 * "Send feedback" dialog: the user describes the issue and the local server
 * forwards it, with this session's transcript when allowed, to the team's
 * Slack through thisiscortex. Rendered in a portal so it outlives the More
 * menu that opened it.
 */
export function SessionFeedbackDialog({ target, onClose }: { target: SessionFeedbackTarget; onClose: () => void }) {
  const t = useTranslations('sessionFeedback');
  const [description, setDescription] = useState('');
  const [includeTranscript, setIncludeTranscript] = useState(true);
  const [phase, setPhase] = useState<Phase>('editing');
  const [error, setError] = useState<string | null>(null);
  const [transcriptAttached, setTranscriptAttached] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const sending = phase === 'sending';

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = window.requestAnimationFrame(() => textareaRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), textarea:not(:disabled), input:not(:disabled)',
      ) || []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  const send = async () => {
    if (!description.trim() || sending) return;
    setPhase('sending');
    setError(null);
    try {
      const response = await fetch(
        `/api/session/${encodeURIComponent(target.slug)}/${encodeURIComponent(target.sessionId)}/feedback`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-cortex-feedback': '1' },
          body: JSON.stringify({ provider: target.provider, description, includeTranscript }),
        },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok !== true) throw new Error(typeof data.error === 'string' ? data.error : t('sendFailed'));
      setTranscriptAttached(data.transcriptAttached === true);
      setPhase('sent');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('sendFailed'));
      setPhase('editing');
    }
  };

  return createPortal(
    <AppOverlay className="mcp-overlay" onClick={sending ? undefined : onClose} role="presentation">
      <div
        ref={dialogRef}
        className={`mcp-card ${styles.card}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-feedback-title"
      >
        <div className="mcp-head">
          <div className="mcp-title" id="session-feedback-title">{t('title')}</div>
          <button type="button" className="mcp-icon-btn" onClick={onClose} aria-label={t('close')} disabled={sending}>
            <X size={16} />
          </button>
        </div>

        {phase === 'sent' ? (
          <>
            <p className={styles.status} role="status">
              {includeTranscript && !transcriptAttached ? t('sentWithoutTranscript') : t('sent')}
            </p>
            <div className={styles.actions}>
              <button type="button" className="mcp-btn mcp-btn-primary" onClick={onClose}>{t('done')}</button>
            </div>
          </>
        ) : (
          <>
            <textarea
              ref={textareaRef}
              className={styles.textarea}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void send();
                }
              }}
              placeholder={t('placeholder')}
              aria-label={t('placeholder')}
              maxLength={MAX_DESCRIPTION_CHARS}
              disabled={sending}
              rows={6}
            />
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={includeTranscript}
                onChange={(event) => setIncludeTranscript(event.target.checked)}
                disabled={sending}
              />
              <span>{t('includeTranscript')}</span>
            </label>
            <p className={styles.disclosure}>
              {includeTranscript ? t('disclosureWithTranscript') : t('disclosure')}
            </p>
            {error ? <p className={styles.error} role="alert">{error}</p> : null}
            <div className={styles.actions}>
              <button type="button" className="mcp-btn" onClick={onClose} disabled={sending}>{t('cancel')}</button>
              <button
                type="button"
                className="mcp-btn mcp-btn-primary"
                onClick={() => void send()}
                disabled={sending || !description.trim()}
              >
                {sending ? t('sending') : t('send')}
              </button>
            </div>
          </>
        )}
      </div>
    </AppOverlay>,
    document.body,
  );
}

export default SessionFeedbackDialog;

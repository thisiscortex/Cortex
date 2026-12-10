'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import type { LockedChatsFailure } from './lockedChatsApi';
import type { LockedChatsDialogState } from './useLockedChats';
import styles from './locked.module.css';

/** Asks for the ChatGPT account PIN for one lock / unlock / show action. */
export default function LockedChatsPinDialog({
  dialog,
  pending,
  onSubmit,
  onClose,
}: {
  dialog: LockedChatsDialogState;
  pending: boolean;
  onSubmit: (pin: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('webConversations');
  const titleId = useId();
  const [pin, setPin] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<Element | null>(null);

  useEffect(() => {
    returnFocusRef.current = document.activeElement;
    inputRef.current?.focus();
    return () => { if (returnFocusRef.current instanceof HTMLElement) returnFocusRef.current.focus(); };
  }, []);
  // A rejected PIN clears the field so the next attempt starts clean.
  useEffect(() => {
    if (dialog.error) { setPin(''); inputRef.current?.focus(); }
  }, [dialog.error]);

  const { purpose, chat, error } = dialog;
  const Icon = purpose === 'lock' ? LockKeyhole : LockKeyholeOpen;
  const submit = () => { if (/^\d{4}$/.test(pin) && !pending) onSubmit(pin); };

  const reason = (failure: LockedChatsFailure) => {
    switch (failure.code) {
      case 'invalid_pin': return t('lock.errInvalidPin');
      case 'invalid_request': return t('lock.errPinFormat');
      case 'pin_locked':
        return failure.retryAfterSeconds
          ? t('lock.errPinLocked', { seconds: failure.retryAfterSeconds })
          : t('lock.errPinLockedLater');
      case 'no_pin': return t('lock.errNoPin');
      case 'not_signed_in': return t('lock.errNotSignedIn');
      case 'network': return t('lock.errNetwork');
      default: return failure.message;
    }
  };
  const headline = (failure: LockedChatsFailure) => {
    // A wrong PIN is a retry, not a failure of the action itself.
    if (failure.code === 'invalid_pin' || failure.code === 'invalid_request') return reason(failure);
    return t(purpose === 'lock' ? 'lock.lockFailed' : purpose === 'unlock' ? 'lock.unlockFailed' : 'lock.showFailed', {
      reason: reason(failure),
    });
  };

  return (
    <div className={styles.backdrop} onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
      >
        <div className={styles.dialogHeader}>
          <span className={styles.dialogIcon}><Icon size={17} strokeWidth={2.1} aria-hidden="true" /></span>
          <h2 id={titleId}>{t(`lock.dialog.${purpose}.title`)}</h2>
        </div>
        {chat && <p className={styles.chatName}>{chat.name}</p>}
        <p className={styles.body}>{t(`lock.dialog.${purpose}.body`)}</p>
        <label className={styles.field}>
          {t('lock.pinLabel')}
          <input
            ref={inputRef}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={pin}
            disabled={pending}
            aria-invalid={error ? true : undefined}
            data-1p-ignore
            data-lpignore="true"
            spellCheck={false}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } }}
          />
        </label>
        {error && <p className={styles.error} role="alert">{headline(error)}</p>}
        <div className={styles.footer}>
          <button type="button" className={styles.secondary} onClick={onClose}>{t('lock.cancel')}</button>
          <button type="button" className={styles.primary} disabled={pending || pin.length !== 4} onClick={submit}>
            {t(`lock.dialog.${purpose}.confirm`)}
          </button>
        </div>
      </div>
    </div>
  );
}

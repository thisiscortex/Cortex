'use client';

import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowUp, Square } from 'lucide-react';
import styles from './session-side-chat.module.css';

/** The side chat's own small composer: Enter sends, Shift+Enter breaks a line. */
export function SideChatComposer({
  value,
  onChange,
  onSend,
  onInterrupt,
  streaming,
  disabled,
  focusKey,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onInterrupt: () => void;
  streaming: boolean;
  disabled: boolean;
  /** Changes when the composer should take focus (panel opened, quote added). */
  focusKey: string | number;
}) {
  const t = useTranslations('sessionSideChat');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    // The workspace clips horizontally; a scrolling focus would shift the whole layout.
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [focusKey]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
  }, [value]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!streaming && !disabled && value.trim()) onSend();
  };

  return (
    <div className={styles.composer}>
      <textarea
        ref={inputRef}
        className={styles.input}
        rows={1}
        value={value}
        placeholder={t('placeholder')}
        aria-label={t('placeholder')}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {streaming ? (
        <button type="button" className={styles.sendButton} onClick={onInterrupt} aria-label={t('stop')} title={t('stop')}>
          <Square size={14} fill="currentColor" aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          className={styles.sendButton}
          onClick={onSend}
          disabled={disabled || !value.trim()}
          aria-label={t('send')}
          title={t('send')}
        >
          <ArrowUp size={16} strokeWidth={2.4} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export default SideChatComposer;

'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowUp } from 'lucide-react';
import { DOT_MESSAGE_MAX_LENGTH } from '@/lib/dots/types';
import styles from './dots.module.css';

const MAX_HEIGHT = 140;

/** Auto-growing message box: Enter sends, Shift+Enter breaks the line, IME composition is respected. */
export default function DotsComposer({ dotName, disabled, onSend, autoFocus }: {
  dotName: string;
  disabled: boolean;
  onSend: (text: string) => void;
  autoFocus: boolean;
}) {
  const t = useTranslations('dots');
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = '0px';
    node.style.height = `${Math.min(MAX_HEIGHT, node.scrollHeight)}px`;
  }, [text]);

  useLayoutEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const canSend = !disabled && text.trim().length > 0 && text.length <= DOT_MESSAGE_MAX_LENGTH;

  const submit = () => {
    if (!canSend) return;
    onSend(text);
    setText('');
    ref.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };

  return (
    <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <textarea
        ref={ref}
        className={styles.composerInput}
        rows={1}
        value={text}
        maxLength={DOT_MESSAGE_MAX_LENGTH}
        placeholder={t('placeholder', { name: dotName })}
        aria-label={t('placeholder', { name: dotName })}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button
        type="submit"
        className={`${styles.sendButton}${canSend ? ` ${styles.sendReady}` : ''}`}
        disabled={!canSend}
        aria-label={t('send')}
        title={t('sendHint')}
      >
        <ArrowUp size={16} strokeWidth={2.6} aria-hidden="true" />
      </button>
    </form>
  );
}

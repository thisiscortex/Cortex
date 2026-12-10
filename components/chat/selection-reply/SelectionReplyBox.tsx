import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import { restoreTranscriptRange } from '../selection/transcriptRange';
import { useRangePosition } from '../selection/useRangePosition';
import { paintReplyHighlight } from './replyHighlight';
import { ReplyQuoteChip } from './ReplyQuoteChip';
import type { SelectionReplyDraft } from './useSelectionReplyDraft';
import styles from './selection-reply.module.css';
export function SelectionReplyBox({
  bodyRef,
  draft,
  busy,
  disabledReason,
  assistant,
  onChange,
  onDismiss,
  onSubmit,
  onStage,
}: {
  bodyRef: RefObject<HTMLElement | null>;
  draft: SelectionReplyDraft;
  busy: boolean;
  disabledReason: string | null;
  assistant: string;
  onChange: (text: string) => void;
  onDismiss: () => void;
  onSubmit: () => Promise<void>;
  onStage: () => Promise<void>;
}) {
  const t = useTranslations('chatSelection');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState<string | null>(null);
  const resolve = useCallback(() => {
    const range = bodyRef.current
      ? restoreTranscriptRange(bodyRef.current, draft.rowKey, draft.anchorText, draft.offset)
      : null;
    paintReplyHighlight('cortex-reply-selection', range);
    return range;
  }, [bodyRef, draft.rowKey, draft.anchorText, draft.offset]);
  const { panelRef, position } = useRangePosition(bodyRef, resolve);
  useEffect(
    () => () => {
      paintReplyHighlight('cortex-reply-selection', null)();
    },
    [],
  );
  const visible = !!position;
  useLayoutEffect(() => {
    if (!visible) return;
    const panel = panelRef.current;
    inputRef.current?.focus({ preventScroll: true });
    return () => {
      if (panel?.contains(document.activeElement))
        bodyRef.current
          ?.closest('#main')
          ?.querySelector<HTMLTextAreaElement>('#chat-input textarea')
          ?.focus({ preventScroll: true });
    };
  }, [draft.id, visible, bodyRef, panelRef]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outside = (event: MouseEvent) => {
      if (!busy && !panelRef.current?.contains(event.target as Node))
        timer = setTimeout(onDismiss, 0);
    };
    document.addEventListener('click', outside);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', outside);
    };
    // Navigation unmounts this owner before the delayed dismissal can erase its draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.id, busy]);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input) {
      input.style.height = 'auto';
      input.style.height = `${Math.min(160, input.scrollHeight)}px`;
    }
  }, [draft.comment]);
  const submit = async (stage: boolean) => {
    if (busy || disabledReason || !draft.comment.trim()) return;
    setError(null);
    try {
      await (stage ? onStage() : onSubmit());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('sendFailed'));
    }
  };
  return (
    <div
      ref={panelRef}
      className={styles.box}
      role="dialog"
      aria-label={t('reply')}
      data-selection-ui
      style={
        position
          ? { left: position.left, top: position.top, width: position.width }
          : { visibility: 'hidden' }
      }
    >
      <ReplyQuoteChip quote={draft.quote} />
      <textarea
        ref={inputRef}
        aria-label={t('reply')}
        placeholder={t('replyTo', { assistant })}
        value={draft.comment}
        disabled={busy}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && !busy) {
            event.preventDefault();
            onDismiss();
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            void submit(event.metaKey || event.ctrlKey);
          }
        }}
      />
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {disabledReason && <p role="status">{disabledReason}</p>}
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={onDismiss}>
          {t('cancel')}
        </button>
        <button
          type="button"
          disabled={busy || !!disabledReason || !draft.comment.trim()}
          title={disabledReason ?? '⌘/Ctrl+Enter'}
          onClick={() => void submit(true)}
        >
          {t('addToPrompt')}
        </button>
        <button
          type="button"
          disabled={busy || !!disabledReason || !draft.comment.trim()}
          title={disabledReason ?? undefined}
          onClick={() => void submit(false)}
        >
          {busy ? t('sending') : t('sendReply')}
        </button>
      </div>
    </div>
  );
}

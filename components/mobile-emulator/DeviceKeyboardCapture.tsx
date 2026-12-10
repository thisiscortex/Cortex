'use client';

import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import styles from './device-keyboard-capture.module.css';

export type MobileDeviceKey =
  | 'enter'
  | 'backspace'
  | 'tab'
  | 'escape'
  | 'arrowUp'
  | 'arrowDown'
  | 'arrowLeft'
  | 'arrowRight'
  | 'deleteForward';

export interface DeviceKeyboardCaptureHandle {
  focus(): void;
}

const KEY_MAP: Readonly<Record<string, MobileDeviceKey>> = Object.freeze({
  Enter: 'enter',
  Backspace: 'backspace',
  Tab: 'tab',
  Escape: 'escape',
  ArrowUp: 'arrowUp',
  ArrowDown: 'arrowDown',
  ArrowLeft: 'arrowLeft',
  ArrowRight: 'arrowRight',
  Delete: 'deleteForward',
});

export const DeviceKeyboardCapture = forwardRef<DeviceKeyboardCaptureHandle, {
  disabled: boolean;
  label: string;
  onText: (text: string) => Promise<unknown>;
  onKey: (key: MobileDeviceKey) => Promise<unknown>;
  onError: (error: unknown) => void;
  onFocusChange?: (focused: boolean) => void;
}>(function DeviceKeyboardCapture({ disabled, label, onText, onKey, onError, onFocusChange }, forwardedRef) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((operation: () => Promise<unknown>) => {
    queue.current = queue.current.then(async () => {
      if (!disabled) await operation();
    }).catch((error) => { onError(error); });
  }, [disabled, onError]);

  const flushText = useCallback((target: HTMLTextAreaElement) => {
    const text = target.value;
    target.value = '';
    if (text) enqueue(() => onText(text));
  }, [enqueue, onText]);

  useImperativeHandle(forwardedRef, () => ({
    focus() {
      if (disabled) return;
      if (inputRef.current) inputRef.current.value = '';
      inputRef.current?.focus({ preventScroll: true });
    },
  }), [disabled]);

  return (
    <textarea
      ref={inputRef}
      className={styles.capture}
      disabled={disabled}
      aria-label={label}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      onFocus={() => onFocusChange?.(true)}
      onBlur={() => onFocusChange?.(false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
        const key = KEY_MAP[event.key];
        if (!key) return;
        event.preventDefault();
        event.currentTarget.value = '';
        enqueue(() => onKey(key));
      }}
      onInput={(event) => {
        if (!event.nativeEvent.isComposing) flushText(event.currentTarget);
      }}
      onCompositionEnd={(event) => flushText(event.currentTarget)}
    />
  );
});

export default DeviceKeyboardCapture;

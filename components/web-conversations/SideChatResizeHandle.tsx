'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import styles from './side-chat-resize.module.css';

/** Bottom/right stay anchored; resize locally without rerendering the transcript. */
export default function SideChatResizeHandle({ popupRef }: { popupRef: RefObject<HTMLDivElement | null> }) {
  const t = useTranslations('webConversations');
  const drag = useRef<{ x: number; y: number; width: number; height: number; popup: HTMLElement } | null>(null);
  const stop = useCallback(() => {
    drag.current?.popup.removeAttribute('data-side-chat-resizing');
    drag.current = null;
  }, []);
  useEffect(() => {
    window.addEventListener('pointerup', stop, true);
    window.addEventListener('pointercancel', stop, true);
    window.addEventListener('blur', stop);
    return () => {
      stop();
      window.removeEventListener('pointerup', stop, true);
      window.removeEventListener('pointercancel', stop, true);
      window.removeEventListener('blur', stop);
    };
  }, [stop]);

  const resize = (width: number, height: number) => {
    const popup = popupRef.current;
    if (!popup) return;
    const parent = popup.offsetParent as HTMLElement | null;
    const maxWidth = Math.max(0, (parent?.clientWidth ?? window.innerWidth) - 28);
    const maxHeight = Math.max(0, (parent?.clientHeight ?? window.innerHeight) - 28);
    popup.style.width = `${Math.min(maxWidth, Math.max(Math.min(320, maxWidth), width))}px`;
    popup.style.height = `${Math.min(maxHeight, Math.max(Math.min(240, maxHeight), height))}px`;
    popup.style.maxWidth = 'calc(100% - 28px)';
    popup.style.maxHeight = 'calc(100% - 28px)';
  };
  return <button type="button" className={styles.handle} aria-label={t('resizeSideChat')} title={t('resizeSideChatHint')}
    onPointerDown={event => {
      const popup = popupRef.current;
      if (event.button !== 0 || !popup) return;
      event.stopPropagation();
      const bounds = popup.getBoundingClientRect();
      drag.current = { x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height, popup };
      popup.setAttribute('data-side-chat-resizing', '');
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start) resize(start.width + start.x - event.clientX, start.height + start.y - event.clientY);
    }}
    onPointerUp={event => {
      stop();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }}
    onPointerCancel={stop} onLostPointerCapture={stop}
    onDoubleClick={() => {
      stop();
      for (const property of ['width', 'height', 'max-width', 'max-height']) popupRef.current?.style.removeProperty(property);
    }}
    onKeyDown={event => {
      if (event.key === 'Escape') { stop(); return; }
      const delta = { ArrowLeft: [24, 0], ArrowRight: [-24, 0], ArrowUp: [0, 24], ArrowDown: [0, -24] }[event.key];
      if (!delta || !popupRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = popupRef.current.getBoundingClientRect();
      resize(bounds.width + delta[0], bounds.height + delta[1]);
    }}>
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M3 10V3H10M3 3L11 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </button>;
}

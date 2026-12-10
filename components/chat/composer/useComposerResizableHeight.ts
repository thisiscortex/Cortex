import { useCallback, useEffect, useRef } from 'react';

const STORAGE_KEY = 'cortex:composer-height';
export const DEFAULT_COMPOSER_MAX_HEIGHT = 160;
const MIN_COMPOSER_HEIGHT = 48;
const MAX_COMPOSER_HEIGHT = 480;
/** Transcript height the composer must never eat into. */
const MIN_TRANSCRIPT_HEIGHT = 120;

function clamp(value: number): number {
  return Math.min(MAX_COMPOSER_HEIGHT, Math.max(MIN_COMPOSER_HEIGHT, value));
}

function readStoredHeight(): number | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? clamp(parsed) : null;
  } catch {
    return null;
  }
}

function persistHeight(value: number | null): void {
  try {
    if (value === null) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    // Best-effort persistence only.
  }
}

/**
 * Tallest the textarea may be right now without pushing the composer toolbar
 * out of `#main` (which clips with overflow: hidden) or squeezing the
 * transcript below its floor. Must be measured before the textarea is reset
 * to `height: auto`, since it is derived from the current layout.
 */
function availableHeight(el: HTMLTextAreaElement): number {
  const main = el.closest('#main');
  const stage = main?.querySelector<HTMLElement>(':scope > .chat-stage');
  const composer = el.closest('#chat-input');
  if (!main || !stage || !composer) return MAX_COMPOSER_HEIGHT;
  const stageFloor = Math.max(parseFloat(getComputedStyle(stage).minHeight) || 0, MIN_TRANSCRIPT_HEIGHT);
  const spareStage = stage.getBoundingClientRect().height - stageFloor;
  const overflow = Math.max(0, composer.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom);
  return el.getBoundingClientRect().height + spareStage - overflow;
}

/**
 * Owns the composer textarea's height. Until the user drags, the textarea
 * auto-grows with its content up to DEFAULT_COMPOSER_MAX_HEIGHT. Dragging the
 * handle pins an explicit height (content scrolls inside it); double-click
 * returns to auto-grow. Either way the height is capped to the space the
 * layout can give, so the toolbar never gets clipped. The pinned value lives
 * in a ref so drag frames don't re-render, and persists to localStorage as a
 * per-viewer convenience.
 */
export function useComposerResizableHeight(textareaRef: React.RefObject<HTMLTextAreaElement | null>) {
  const pinnedHeightRef = useRef<number | null>(null);
  const initialized = useRef(false);
  if (!initialized.current) {
    initialized.current = true;
    pinnedHeightRef.current = readStoredHeight();
  }

  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(null);

  /** Size the textarea to its content (or the pinned height), within the space available. */
  const fitTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const cap = availableHeight(el);
    el.style.height = 'auto';
    const wanted = pinnedHeightRef.current ?? Math.min(el.scrollHeight, DEFAULT_COMPOSER_MAX_HEIGHT);
    el.style.height = Math.min(wanted, cap) + 'px';
  }, [textareaRef]);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      pinnedHeightRef.current = clamp(drag.startHeight + (drag.startY - event.clientY));
      fitTextarea();
    };
    const onPointerUp = () => {
      if (!dragStateRef.current) return;
      dragStateRef.current = null;
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
      // Keep what the layout actually allowed, not the overshoot past the cap.
      const rendered = textareaRef.current?.getBoundingClientRect().height;
      if (rendered && pinnedHeightRef.current !== null) {
        pinnedHeightRef.current = clamp(Math.min(pinnedHeightRef.current, rendered));
      }
      persistHeight(pinnedHeightRef.current);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('resize', fitTextarea);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', fitTextarea);
    };
  }, [fitTextarea, textareaRef]);

  const onHandlePointerDown = useCallback(
    (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      // Start from what is on screen, not the stored value, so the first drag
      // tracks the cursor even when the textarea is still auto-sized.
      const renderedHeight = textareaRef.current?.getBoundingClientRect().height;
      dragStateRef.current = {
        startY: event.clientY,
        startHeight: renderedHeight || pinnedHeightRef.current || DEFAULT_COMPOSER_MAX_HEIGHT,
      };
      document.body.style.cursor = 'ns-resize';
      document.body.style.userSelect = 'none';
    },
    [textareaRef],
  );

  const onHandleDoubleClick = useCallback(() => {
    pinnedHeightRef.current = null;
    persistHeight(null);
    fitTextarea();
  }, [fitTextarea]);

  return { fitTextarea, onHandlePointerDown, onHandleDoubleClick };
}

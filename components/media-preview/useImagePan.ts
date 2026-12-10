'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

const DRAG_THRESHOLD_PX = 4;
const DRAG_CLICK_SUPPRESSION_MS = 400;

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
  startScrollTop: number;
  moved: boolean;
}

function clamp(value: number, maximum: number): number {
  return Math.min(Math.max(0, maximum), Math.max(0, value));
}

export function useImagePan({
  enabled,
  viewportRef,
}: {
  enabled: boolean;
  viewportRef: RefObject<HTMLDivElement | null>;
}) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const suppressDoubleClickUntilRef = useRef(0);

  const stopDragging = useCallback((pointerId?: number) => {
    const drag = dragRef.current;
    if (!drag || (pointerId !== undefined && drag.pointerId !== pointerId)) return;
    dragRef.current = null;
    setDragging(false);
    const viewport = viewportRef.current;
    if (viewport?.hasPointerCapture?.(drag.pointerId)) {
      viewport.releasePointerCapture(drag.pointerId);
    }
  }, [viewportRef]);

  useEffect(() => {
    const onBlur = () => stopDragging();
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [stopDragging]);

  useEffect(() => {
    if (!enabled) stopDragging();
  }, [enabled, stopDragging]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (!viewport || !enabled || event.button !== 0 || !event.isPrimary) return;
    if (viewport.scrollWidth <= viewport.clientWidth && viewport.scrollHeight <= viewport.clientHeight) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: viewport.scrollLeft,
      startScrollTop: viewport.scrollTop,
      moved: false,
    };
    viewport.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    const drag = dragRef.current;
    if (!viewport || !drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) return;
    if (!drag.moved) {
      drag.moved = true;
      setDragging(true);
    }
    event.preventDefault();
    viewport.scrollLeft = clamp(
      drag.startScrollLeft - deltaX,
      viewport.scrollWidth - viewport.clientWidth,
    );
    viewport.scrollTop = clamp(
      drag.startScrollTop - deltaY,
      viewport.scrollHeight - viewport.clientHeight,
    );
  };

  const finishPointerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) suppressDoubleClickUntilRef.current = performance.now() + DRAG_CLICK_SUPPRESSION_MS;
    stopDragging(event.pointerId);
  };

  return {
    dragging,
    stopDragging,
    shouldSuppressDoubleClick: () => performance.now() < suppressDoubleClickUntilRef.current,
    dragHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishPointerDrag,
      onPointerCancel: finishPointerDrag,
      onLostPointerCapture: () => stopDragging(),
    },
  };
}

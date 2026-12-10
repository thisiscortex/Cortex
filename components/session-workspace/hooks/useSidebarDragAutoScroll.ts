'use client';

import { useEffect } from 'react';
import { PROJECT_PIN_DRAG_TYPE, SESSION_DRAG_TYPE } from '../sidebarFolders';

/** Band inside the list's top and bottom edges that already scrolls. */
const EDGE_PX = 36;
/** Distance past the band at which the speed reaches its maximum. */
const RAMP_PX = 120;
const MIN_SPEED_PX_PER_S = 80;
const MAX_SPEED_PX_PER_S = 1400;
/** How far the cursor may drift sideways out of the list and still scroll it. */
const SIDE_SLOP_PX = 96;
/** The window gets no dragover while the cursor is outside it or over a native view. */
const STALE_POINTER_MS = 1000;
const MAX_FRAME_S = 0.05;

type Bounds = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;

/** Signed list scroll speed in px/s for a drag cursor; negative scrolls up. */
export function dragAutoScrollVelocity(pointer: { x: number; y: number }, bounds: Bounds): number {
  if (bounds.bottom <= bounds.top || bounds.right <= bounds.left) return 0;
  if (pointer.x < bounds.left - SIDE_SLOP_PX || pointer.x > bounds.right + SIDE_SLOP_PX) return 0;
  // A list shorter than both bands must not scroll in both directions at once.
  const edge = Math.min(EDGE_PX, (bounds.bottom - bounds.top) / 2);
  const up = bounds.top + edge - pointer.y;
  const down = pointer.y - (bounds.bottom - edge);
  const depth = Math.max(up, down);
  if (depth <= 0) return 0;
  const ratio = Math.min(depth / (edge + RAMP_PX), 1);
  const speed = MIN_SPEED_PX_PER_S + (MAX_SPEED_PX_PER_S - MIN_SPEED_PX_PER_S) * ratio * ratio;
  return up > 0 ? -speed : speed;
}

/**
 * Chromium only scrolls a drag while the cursor is inside the scroller, so the
 * list froze as soon as the cursor went above or below it. This keeps a sidebar
 * session or project-pin drag scrolling #sidebar-body from anywhere near it.
 */
export function useSidebarDragAutoScroll(): void {
  useEffect(() => {
    const pointer = { x: 0, y: 0, at: 0 };
    let frame: number | null = null;
    let lastFrameAt = 0;
    // scrollTop can round away sub-pixel steps, which would stall the slow speeds.
    let carry = 0;

    const stop = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      carry = 0;
    };
    const step = (now: number) => {
      frame = null;
      const list = document.getElementById('sidebar-body');
      if (!list || performance.now() - pointer.at > STALE_POINTER_MS) { carry = 0; return; }
      const velocity = dragAutoScrollVelocity(pointer, list.getBoundingClientRect());
      if (!velocity) { carry = 0; return; }
      carry += velocity * Math.min((now - lastFrameAt) / 1000, MAX_FRAME_S);
      lastFrameAt = now;
      const whole = Math.trunc(carry);
      if (whole) { list.scrollTop += whole; carry -= whole; }
      frame = requestAnimationFrame(step);
    };
    const onDragOver = (event: DragEvent) => {
      const types = event.dataTransfer?.types;
      if (!types?.includes(SESSION_DRAG_TYPE) && !types?.includes(PROJECT_PIN_DRAG_TYPE)) return;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.at = performance.now();
      if (frame !== null) return;
      lastFrameAt = performance.now();
      frame = requestAnimationFrame(step);
    };

    // Capture: drop targets stop propagation, and a drop must still end the scroll.
    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('drop', stop, true);
    window.addEventListener('dragend', stop, true);
    return () => {
      stop();
      window.removeEventListener('dragover', onDragOver, true);
      window.removeEventListener('drop', stop, true);
      window.removeEventListener('dragend', stop, true);
    };
  }, []);
}

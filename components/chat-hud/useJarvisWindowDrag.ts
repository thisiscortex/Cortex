'use client';

import { useEffect } from 'react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';

// A press that moves less than this is a click, not a drag.
const DRAG_PX = 4;
// Keeps the window solid to the pointer while it is dragged (useChatHudClickThrough).
const SOLID = 'data-chat-hud-solid';

/**
 * Drags the Jarvis window from anywhere in a `[data-jarvis-drag]` view, its
 * buttons and empty message field included. Pointer based, because a native
 * `app-region` on views that change mid-call does not drag.
 * Screen coordinates: client ones barely move while the window follows.
 */
export function useJarvisWindowDrag(): void {
  useEffect(() => {
    let pointer: number | null = null;
    let lastX = 0;
    let lastY = 0;
    let dragged = false;
    const down = (event: PointerEvent) => {
      const target = event.target as Element | null;
      dragged = false;
      if (event.button !== 0 || !target?.closest('[data-jarvis-drag]')) return;
      const field = target.closest('input');
      // In a written message, dragging selects the text.
      if (field?.value) return;
      pointer = event.pointerId;
      lastX = event.screenX;
      lastY = event.screenY;
      document.documentElement.setAttribute(SOLID, 'true');
      // Keeps the moves coming when the pointer outruns the window.
      target.setPointerCapture?.(event.pointerId);
      // The empty field still takes the focus of a plain click.
      if (!field) event.preventDefault();
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      const x = event.screenX - lastX;
      const y = event.screenY - lastY;
      if ((!x && !y) || (!dragged && Math.hypot(x, y) < DRAG_PX)) return;
      lastX = event.screenX;
      lastY = event.screenY;
      dragged = true;
      void getChatHudWindowBridge()?.moveBy({ x, y });
    };
    const up = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      pointer = null;
      document.documentElement.removeAttribute(SOLID);
    };
    // A finished drag is not a press of the thing that was dragged.
    const click = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.stopPropagation();
      event.preventDefault();
    };
    window.addEventListener('click', click, true);
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('click', click, true);
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.documentElement.removeAttribute(SOLID);
    };
  }, []);
}

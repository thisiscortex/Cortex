'use client';

import { useEffect } from 'react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';

/**
 * Drags the Jarvis window from any `[data-jarvis-drag]` view. Pointer based,
 * because a native `app-region` on views that mount mid-call does not drag.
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
      if (event.button !== 0 || !target?.closest('[data-jarvis-drag]')) return;
      pointer = event.pointerId;
      dragged = false;
      lastX = event.screenX;
      lastY = event.screenY;
      // Keeps the moves coming when the pointer outruns the window.
      target.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      const x = event.screenX - lastX;
      const y = event.screenY - lastY;
      if (!x && !y) return;
      lastX = event.screenX;
      lastY = event.screenY;
      dragged = true;
      void getChatHudWindowBridge()?.moveBy({ x, y });
    };
    const up = (event: PointerEvent) => { if (event.pointerId === pointer) pointer = null; };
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
    };
  }, []);
}

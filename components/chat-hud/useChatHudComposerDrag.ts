'use client';

import { useEffect } from 'react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';

/** Long-press arms the drag after this long (06-hermes-hud-architecture.md §14). */
const ARM_AFTER_MS = 140;
/** Movement over this many pixels before arming cancels the gesture — it was a scroll/select, not a drag. */
const CANCEL_MOVE_PX = 8;

/**
 * Long-press-to-drag on the real composer
 * (plans/cortex-chat-hud/06-hermes-hud-architecture.md §14).
 *
 * The HUD deliberately never declares `-webkit-app-region: drag`: an Electron
 * drag region swallows the same pointer stream the click-through hit test
 * needs, which can strand the window in its last mouse-transparency state.
 *
 * Screen coordinates are load-bearing. Client coordinates are relative to the
 * window, so while the window itself is following the pointer they stay
 * nearly constant and the window barely moves.
 *
 * While dragging, the shell is marked `data-chat-hud-solid` — the same
 * attribute `useChatHudClickThrough` already treats as "keep the native
 * window solid" — so the drag cannot be interrupted by the window turning
 * mouse-transparent mid-gesture.
 */
export function useChatHudComposerDrag(rootRef: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const bridge = getChatHudWindowBridge();
    const root = rootRef.current;
    if (!bridge || !root) return undefined;

    let armTimer: ReturnType<typeof setTimeout> | null = null;
    let armed = false;
    let dragged = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let capturedBy: HTMLElement | null = null;
    let activePointerId = -1;

    const disarm = () => {
      if (armTimer) clearTimeout(armTimer);
      armTimer = null;
      armed = false;
      if (capturedBy) {
        try {
          capturedBy.releasePointerCapture?.(activePointerId);
        } catch {
          // The pointer may already have been released by the browser.
        }
      }
      capturedBy = null;
      root.removeAttribute('data-chat-hud-solid');
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return; // Primary button only.
      const target = event.target as HTMLElement | null;
      // Only the composer bar itself is a drag handle — never its buttons,
      // menus, or the transcript band, which have their own click behavior.
      const composer = target?.closest('#chat-input');
      if (!composer) return;
      if (target?.closest('button, a, [role="button"], [role="menu"], [role="dialog"]')) return;

      activePointerId = event.pointerId;
      startX = event.screenX;
      startY = event.screenY;
      lastX = event.screenX;
      lastY = event.screenY;
      dragged = false;
      armTimer = setTimeout(() => {
        armed = true;
        armTimer = null;
        // Blur the caret so dragging doesn't also select text in the textarea.
        (document.activeElement as HTMLElement | null)?.blur?.();
        const handle = composer as HTMLElement;
        try {
          handle.setPointerCapture?.(event.pointerId);
          capturedBy = handle;
        } catch {
          // Capture is an optimization: without it the drag simply stops when
          // the pointer leaves the composer, rather than failing outright.
        }
        root.setAttribute('data-chat-hud-solid', 'true');
      }, ARM_AFTER_MS);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (activePointerId !== event.pointerId) return;
      if (!armed) {
        if (armTimer && (Math.abs(event.screenX - startX) > CANCEL_MOVE_PX || Math.abs(event.screenY - startY) > CANCEL_MOVE_PX)) {
          clearTimeout(armTimer);
          armTimer = null;
        }
        return;
      }
      const dx = event.screenX - lastX;
      const dy = event.screenY - lastY;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      if (dx === 0 && dy === 0) return;
      lastX = event.screenX;
      lastY = event.screenY;
      dragged = true;
      void bridge.moveBy({ x: dx, y: dy });
    };

    const onPointerUp = (event: PointerEvent) => {
      if (activePointerId !== event.pointerId) return;
      disarm();
      activePointerId = -1;
    };

    // A completed drag must not also fire the click it would otherwise
    // produce — that click would land on the composer and refocus it.
    const onClickCapture = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.stopPropagation();
      event.preventDefault();
    };

    root.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    root.addEventListener('click', onClickCapture, true);

    return () => {
      disarm();
      root.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      root.removeEventListener('click', onClickCapture, true);
    };
  }, [rootRef]);
}

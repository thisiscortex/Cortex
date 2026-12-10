'use client';

import { useEffect, useRef } from 'react';
import { getChatHudWindowBridge } from '@/lib/chat-hud';

/**
 * Click-through hit test for the chat-hud window
 * (plans/cortex-chat-hud/03-target-architecture.md §7). Empty transparent
 * regions must pass the user's clicks to the app underneath; visible
 * controls, menus, approvals, and the composer must stay interactive.
 *
 * Algorithm (matches the plan's numbered steps):
 * 1. Track the last cursor point.
 * 2. Use `document.elementFromPoint` against the HUD root to decide whether a
 *    real, pointer-enabled surface is under the cursor.
 * 3. Stay solid while a portal/dialog/menu owns focus, or a drag is in
 *    progress — approximated here as "any open `[role="dialog"]`,
 *    `[role="menu"]`, or `[data-chat-hud-solid]` element exists," since the
 *    composer's popovers/slash-menu/permission-select portals are expected to
 *    render with one of those roles.
 * 4. Call `setIgnoreMouseEvents(ignore, {forward:true})` — done here via the
 *    `chatHud.setIgnoreMouse` bridge, which the main process maps 1:1 onto
 *    that Electron API.
 * 5. On Linux, `chatHud.onCursor` delivers points the main process already
 *    polled and converted (electron/chat-hud-cursor.js), since Electron has
 *    no ignore-mouse-but-forward-move primitive there.
 * 6. Unknown/lost cursor state defaults to solid.
 */
export function useChatHudClickThrough(rootRef: React.RefObject<HTMLElement | null>): void {
  const ignoringRef = useRef(false);

  useEffect(() => {
    const bridge = getChatHudWindowBridge();
    if (!bridge) return undefined;

    const isPointerSurfaceUnderCursor = (x: number, y: number): boolean => {
      const root = rootRef.current;
      if (!root) return true; // Unknown state defaults to solid.
      const solidPortalOpen = !!document.querySelector('[role="dialog"], [role="menu"], [data-chat-hud-solid="true"]');
      if (solidPortalOpen) return true;
      const el = document.elementFromPoint(x, y);
      if (!el) return true; // Unknown state defaults to solid.
      // The HUD's scaffolding is `pointer-events: none`, so `elementFromPoint`
      // sees straight through empty regions to the document itself. That is
      // the spotlight shell's transparent space — exactly what must pass
      // clicks to the app underneath. Without this the whole window stays
      // solid, because `root.contains(document.body)` is false.
      if (el === document.body || el === document.documentElement) return false;
      if (!root.contains(el)) return true; // Some other overlay we don't own: stay solid, never guess.
      if (el === root) return false; // The bare shell background — nothing interactive here.
      // A real control is anything that isn't the shell's own transparent background layer.
      const isBackgroundLayer = el.hasAttribute('data-chat-hud-shell');
      return !isBackgroundLayer;
    };

    const applyIgnore = (ignore: boolean) => {
      if (ignoringRef.current === ignore) return;
      ignoringRef.current = ignore;
      void bridge.setIgnoreMouse(ignore);
    };

    const onMouseMove = (event: MouseEvent) => {
      applyIgnore(!isPointerSurfaceUnderCursor(event.clientX, event.clientY));
    };
    window.addEventListener('mousemove', onMouseMove);

    const unsubscribeCursor = bridge.onCursor((point) => {
      if (!point) {
        applyIgnore(false); // Outside the window entirely — nothing to hit-test; stay solid.
        return;
      }
      applyIgnore(!isPointerSurfaceUnderCursor(point.x, point.y));
    });

    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      unsubscribeCursor();
    };
  }, [rootRef]);
}

'use strict';

/**
 * Linux click-through has no OS-level "ignore mouse but forward move events"
 * primitive the way macOS/Windows `setIgnoreMouseEvents(ignore, {forward:true})`
 * does, so the controller polls `screen.getCursorScreenPoint()` and converts
 * it into window-local, zoom-adjusted coordinates for the renderer's own
 * `document.elementFromPoint` hit test
 * (plans/cortex-chat-hud/03-target-architecture.md §7, point 5).
 *
 * This module is the pure conversion + change-detection piece, split out so
 * it's testable without a real display or Electron's `screen` module.
 */

/**
 * Converts an absolute screen point into window-local CSS pixel coordinates.
 * Returns `null` when the point falls outside the window bounds — the
 * contract says "forward only changed points," and a point outside the
 * window is never something the renderer's hit test should see.
 */
function screenPointToWindowLocal(screenPoint, windowBounds, zoomFactor = 1) {
  if (!screenPoint || !windowBounds) return null;
  const { x, y } = screenPoint;
  const { x: wx, y: wy, width, height } = windowBounds;
  if (x < wx || y < wy || x >= wx + width || y >= wy + height) return null;
  const factor = zoomFactor > 0 ? zoomFactor : 1;
  return {
    x: (x - wx) / factor,
    y: (y - wy) / factor,
  };
}

/**
 * Creates a change-detecting forwarder: call `poll(screenPoint, windowBounds, zoomFactor)`
 * on each tick, and it invokes `onChange(localPoint | null)` only when the
 * resolved local point (or its outside-bounds `null`) differs from last time.
 */
function createCursorChangeTracker(onChange) {
  let last;
  let hasLast = false;
  return {
    poll(screenPoint, windowBounds, zoomFactor = 1) {
      const next = screenPointToWindowLocal(screenPoint, windowBounds, zoomFactor);
      const changed = !hasLast
        || (next === null) !== (last === null)
        || (next && last && (next.x !== last.x || next.y !== last.y));
      if (changed) {
        onChange(next);
        last = next;
        hasLast = true;
      }
    },
    reset() {
      hasLast = false;
      last = undefined;
    },
  };
}

const LINUX_CURSOR_POLL_INTERVAL_MS = 60;

module.exports = {
  LINUX_CURSOR_POLL_INTERVAL_MS,
  screenPointToWindowLocal,
  createCursorChangeTracker,
};

'use strict';

/**
 * Pure decision logic for plans/cortex-chat-hud/03-target-architecture.md §9
 * "Screen-capture and input arbitration". Kept separate from both the
 * chat-hud window controller and the computer-control bridge so the
 * arbitration rules are independently testable without a real display,
 * capture backend, or nut.js dependency.
 *
 * This module makes decisions; it performs no I/O. The caller (the
 * computer-control bridge, wherever its real screenshot/click execution
 * lives) is responsible for actually hiding/restoring the window or moving
 * the mouse, using the decision this module returns.
 */

/** True when `point` falls inside `bounds` (screen coordinates, inclusive of the top-left corner, exclusive of the far edges). */
function pointInBounds(point, bounds) {
  if (!point || !bounds) return false;
  return point.x >= bounds.x
    && point.y >= bounds.y
    && point.x < bounds.x + bounds.width
    && point.y < bounds.y + bounds.height;
}

/**
 * Decides how a screen-coordinate mouse action (`click`, `move_mouse`, `drag`,
 * `scroll`) should be arbitrated against the HUD's current bounds.
 *
 * - `pass`: outside the HUD (or the HUD is hidden/not tracked) — proceed unchanged.
 * - `move-clear`: the point is inside the HUD; the HUD can be relocated to an
 *   on-screen position that no longer covers the point, so the caller should
 *   move it, perform the action, then move it back.
 * - `fail`: the point is inside the HUD and no on-screen position clears it —
 *   the caller must fail the tool call rather than click blind.
 *
 * `displaySize` is the display the point is on; a HUD wider or taller than the
 * available clear space cannot be relocated to fully clear the point, so that
 * case fails rather than silently returning a `move-clear` that can't work.
 */
function resolveClickArbitration({ point, hudBounds, hudVisible, displaySize }) {
  if (!hudVisible || !hudBounds || !pointInBounds(point, hudBounds)) {
    return { action: 'pass' };
  }
  if (!displaySize || hudBounds.width >= displaySize.width || hudBounds.height >= displaySize.height) {
    return { action: 'fail', reason: 'chat_hud_collision_unclearable' };
  }
  // Any position fully outside the point clears it; parking at (0,0) is
  // deterministic and simple, and displaySize already proved it fits.
  const clearedBounds = { ...hudBounds, x: 0, y: 0 };
  if (pointInBounds(point, clearedBounds)) {
    // (0,0) still covers the point (e.g. the point itself is near the origin) —
    // try the opposite corner instead.
    const altBounds = { ...hudBounds, x: displaySize.width - hudBounds.width, y: displaySize.height - hudBounds.height };
    if (pointInBounds(point, altBounds)) {
      return { action: 'fail', reason: 'chat_hud_collision_unclearable' };
    }
    return { action: 'move-clear', clearedBounds: altBounds };
  }
  return { action: 'move-clear', clearedBounds };
}

/**
 * Decides whether a screenshot/display-inspection tool call needs the HUD
 * hidden for its duration. `contentProtectionVerified` is true only on a
 * platform+capture-backend combination that has been proven to exclude a
 * `setContentProtection(true)` window from capture; everywhere else, falls
 * back to hide/restore.
 */
function resolveCaptureExclusion({ hudVisible, contentProtectionVerified }) {
  if (!hudVisible) return { action: 'none' };
  if (contentProtectionVerified) return { action: 'content-protection' };
  return { action: 'hide-restore' };
}

module.exports = { pointInBounds, resolveClickArbitration, resolveCaptureExclusion };

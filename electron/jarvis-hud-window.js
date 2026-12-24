'use strict';

// The Jarvis HUD window can fold into one red dot and come back, and can be
// raised above whatever covers it. The page draws the dot; this moves the window.
const DOT = 44;
// Where the HUD can be sent, as [across, down] shares of the free space.
const POSITIONS = {
  top_left: [0, 0], top: [0.5, 0], top_right: [1, 0],
  left: [0, 0.5], center: [0.5, 0.5], right: [1, 0.5],
  bottom_left: [0, 1], bottom: [0.5, 1], bottom_right: [1, 1],
};
// Within this of a screen's top edge the bar is drawn at the top of the window.
const TOP_REACH = 4;
const INSET = 8;
const GLIDE_MS = 260;
const FRAME_MS = 16;

function createJarvisHudWindow({ getWindow, screen, minBounds, duration = GLIDE_MS }) {
  let expanded = null;
  let collapsed = false;
  let timer = null;

  const stopGlide = () => { clearInterval(timer); timer = null; };

  /** Eases the window from where it is to `to`, then runs `done`. */
  function glide(win, to, done) {
    stopGlide();
    const from = win.getBounds();
    const steps = Math.round(duration / FRAME_MS);
    let step = 0;
    const frame = () => {
      if (win.isDestroyed?.()) return stopGlide();
      step += 1;
      const eased = steps ? 1 - (1 - step / steps) ** 3 : 1;
      const at = (key) => Math.round(from[key] + (to[key] - from[key]) * eased);
      win.setBounds({ x: at('x'), y: at('y'), width: at('width'), height: at('height') });
      if (step >= steps) { stopGlide(); done?.(); }
    };
    if (!steps) frame();
    else timer = setInterval(frame, FRAME_MS);
  }

  function setCollapsed(next) {
    const win = getWindow();
    if (!win || next === collapsed) return Boolean(win);
    collapsed = next;
    if (next) {
      // Still set if it was told to fold again while opening.
      expanded ||= win.getBounds();
      win.setMinimumSize?.(DOT, DOT);
      win.webContents.send('chat-hud:collapsed', true);
      // The bottom left corner of whichever screen the HUD is on.
      const bounds = win.getBounds();
      const area = screen?.getDisplayMatching?.(bounds)?.workArea || bounds;
      glide(win, { x: area.x + INSET, y: area.y + area.height - DOT - INSET, width: DOT, height: DOT });
    } else {
      // The panel is drawn once the window is its size again, not squeezed on the way.
      glide(win, expanded, () => {
        expanded = null;
        win.setMinimumSize?.(minBounds.minWidth, minBounds.minHeight);
        win.webContents.send('chat-hud:collapsed', false);
      });
    }
    return true;
  }

  /** Tells the page which edge of its window the bar belongs on. */
  function syncAnchor(bounds) {
    const win = getWindow();
    if (!win) return;
    const at = bounds || expanded || win.getBounds();
    const area = screen?.getDisplayMatching?.(at)?.workArea;
    win.webContents.send('chat-hud:anchor', area && at.y - area.y <= TOP_REACH ? 'top' : 'bottom');
  }

  /**
   * Sends the HUD to a place on a screen. Screens are counted from 1, left to
   * right; without one it stays on its own. A folded HUD moves its dot and
   * opens there. The HUD already keeps a margin inside its window.
   */
  function moveTo(position, screenNumber) {
    const win = getWindow();
    const share = POSITIONS[position];
    if (!win || !share) return false;
    const from = expanded || win.getBounds();
    const displays = [...(screen?.getAllDisplays?.() || [])].sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
    const display = screenNumber === undefined ? screen?.getDisplayMatching?.(from) : displays[screenNumber - 1];
    if (!display) return false;
    const area = display.workArea;
    const place = (width, height, inset) => ({
      x: Math.round(area.x + inset + share[0] * (area.width - width - 2 * inset)),
      y: Math.round(area.y + inset + share[1] * (area.height - height - 2 * inset)),
      width,
      height,
    });
    const to = place(from.width, from.height, 0);
    syncAnchor(to);
    if (collapsed) {
      expanded = to;
      glide(win, place(DOT, DOT, INSET));
    } else {
      // Also ends an opening glide, which would otherwise carry it back.
      const opening = expanded !== null;
      expanded = null;
      glide(win, to, opening ? () => {
        win.setMinimumSize?.(minBounds.minWidth, minBounds.minHeight);
        win.webContents.send('chat-hud:collapsed', false);
      } : undefined);
    }
    return true;
  }

  function raise() {
    const win = getWindow();
    if (!win) return false;
    // Above other apps' floating panels and overlays, not only ordinary windows.
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.showInactive?.();
    win.moveTop?.();
    return true;
  }

  // Not an ordinary place while folded or on the way: the caller does not save it.
  const isCollapsed = () => expanded !== null;
  return { setCollapsed, moveTo, syncAnchor, raise, isCollapsed, reset: () => { stopGlide(); expanded = null; collapsed = false; } };
}

module.exports = { createJarvisHudWindow, DOT, POSITIONS };

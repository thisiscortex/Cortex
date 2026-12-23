'use strict';

// The Jarvis HUD window can fold into one red dot and come back, and can be
// raised above whatever covers it. The page draws the dot; this moves the window.
const DOT = 44;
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
  return { setCollapsed, raise, isCollapsed, reset: () => { stopGlide(); expanded = null; collapsed = false; } };
}

module.exports = { createJarvisHudWindow, DOT };

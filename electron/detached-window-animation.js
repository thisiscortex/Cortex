'use strict';

/**
 * Geometry and timing for the Cortex Browser "open this page in its own
 * window" gesture.
 *
 * The page itself is a native `WebContentsView`, which has no opacity or
 * transform to animate. The one thing that *can* move is the window that hosts
 * it, so the transition is expressed as a window tween: on open the window
 * grows out of the dock's on-screen rectangle, and on close it shrinks back
 * into it, fading in step. Keeping the maths here (rather than inline in the
 * controller) makes the motion testable without booting Electron.
 */

const DEFAULT_FRAME_MS = 16;

function easeOutCubic(progress) {
  const t = clamp01(progress);
  return 1 - ((1 - t) ** 3);
}

/**
 * Progress values for one animation, always starting past 0 and ending exactly
 * at 1 so the caller lands on the target bounds even for odd durations.
 */
function tweenProgress(durationMs, frameMs = DEFAULT_FRAME_MS) {
  const duration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  const frame = Number.isFinite(frameMs) && frameMs > 0 ? frameMs : DEFAULT_FRAME_MS;
  if (duration <= 0) return [1];

  const steps = [];
  for (let elapsed = frame; elapsed < duration; elapsed += frame) {
    steps.push(elapsed / duration);
  }
  steps.push(1);
  return steps;
}

function interpolateBounds(from, to, progress) {
  const eased = easeOutCubic(progress);
  return {
    x: Math.round(lerp(from.x, to.x, eased)),
    y: Math.round(lerp(from.y, to.y, eased)),
    width: Math.max(1, Math.round(lerp(from.width, to.width, eased))),
    height: Math.max(1, Math.round(lerp(from.height, to.height, eased))),
  };
}

function interpolateOpacity(from, to, progress) {
  return Number(clamp01(lerp(from, to, easeOutCubic(progress))).toFixed(3));
}

/**
 * Where the browser dock sits on screen, given the main window's content
 * rectangle and the dock bounds the renderer last reported (content-relative
 * CSS pixels).
 *
 * Returns null when there is nothing meaningful to fly out of — the dock is
 * hidden, collapsed, or the window geometry is unavailable — and the caller
 * then falls back to a plain fade.
 */
function dockScreenBounds(contentBounds, dockBounds, { minSize = 20 } = {}) {
  if (!contentBounds || !dockBounds) return null;
  if (dockBounds.visible !== true) return null;
  if (!(dockBounds.width >= minSize) || !(dockBounds.height >= minSize)) return null;
  if (!Number.isFinite(contentBounds.x) || !Number.isFinite(contentBounds.y)) return null;

  return {
    x: Math.round(contentBounds.x + dockBounds.x),
    y: Math.round(contentBounds.y + dockBounds.y),
    width: Math.round(dockBounds.width),
    height: Math.round(dockBounds.height),
  };
}

function lerp(from, to, t) {
  return from + ((to - from) * t);
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}

module.exports = {
  DEFAULT_FRAME_MS,
  dockScreenBounds,
  easeOutCubic,
  interpolateBounds,
  interpolateOpacity,
  tweenProgress,
};

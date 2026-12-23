'use strict';

// One video shows every display, placed as they sit on the desk. The voice model
// only receives new pictures with the user's next words, so it cannot switch
// between displays in the middle of a task.
//
// The model shrinks a picture above roughly 1.45 million pixels before reading
// it, and then answers in the shrunken picture's coordinates: stay below that.
const MAX_EDGE = 1440;
const MAX_PIXELS = 1_400_000;
const MAX_SINGLE_WIDTH = 1280;

/** Main display first, the others left to right. */
function orderedDisplays(screen) {
  const main = screen.getPrimaryDisplay();
  const others = (screen.getAllDisplays?.() || [])
    .filter((display) => display.id !== main.id)
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  return [main, ...others];
}

/** Size of the video and where each display lies in it. */
function videoLayout(displays) {
  const left = Math.min(...displays.map(({ bounds }) => bounds.x));
  const top = Math.min(...displays.map(({ bounds }) => bounds.y));
  const width = Math.max(...displays.map(({ bounds }) => bounds.x + bounds.width)) - left;
  const height = Math.max(...displays.map(({ bounds }) => bounds.y + bounds.height)) - top;
  const maxWidth = displays.length > 1 ? MAX_EDGE : MAX_SINGLE_WIDTH;
  const scale = Math.min(1, maxWidth / width, MAX_EDGE / height, Math.sqrt(MAX_PIXELS / (width * height)));
  const fit = (value) => Math.round(value * scale);
  return {
    width: fit(width),
    height: fit(height),
    screens: displays.map(({ bounds }) => ({ x: fit(bounds.x - left), y: fit(bounds.y - top), width: fit(bounds.width), height: fit(bounds.height) })),
  };
}

/**
 * Whether a `display-metrics-changed` moves what a call sees or clicks. A window going full screen,
 * or the Dock hiding, only changes the work area.
 */
const movesScreens = (metrics = []) => metrics.some((metric) => metric === 'bounds' || metric === 'scaleFactor' || metric === 'rotation');

/** "left of the main screen, portrait": how the user would point at it. */
function describeDisplay(display, main) {
  const { x, y, width, height } = display.bounds;
  if (display.id === main.id) return 'main screen';
  const side = x + width <= main.bounds.x ? 'left of' : x >= main.bounds.x + main.bounds.width ? 'right of'
    : y < main.bounds.y ? 'above' : 'below';
  return `${side} the main screen${height > width ? ', portrait' : ''}`;
}

module.exports = { orderedDisplays, videoLayout, describeDisplay, movesScreens };

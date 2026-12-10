import assert from 'node:assert/strict';
import { clipViewRectToRect, clipViewRectToViewport } from '../lib/internal-browser-view-bounds';

/**
 * Verifies that the internal browser's native view rect is clipped to the
 * renderer viewport before it reaches the main process.
 *
 * The regression this locks in: the Cortex Browser dock's host rect was sent
 * to `WebContentsView.setBounds` unclipped. Opening docked DevTools shrinks the
 * renderer without shrinking the window, so the native page kept a rect that
 * reached past the viewport and painted on top of the DevTools panel.
 *
 * Run: bun scripts/verify-internal-browser-view-bounds.ts
 */

// A rect that fits the viewport is passed through unchanged (rounded).
assert.deepEqual(
  clipViewRectToViewport({ x: 617.4, y: 96.2, width: 525.3, height: 700.4 }, { width: 1440, height: 900 }),
  { x: 617, y: 96, width: 526, height: 701 },
);

// Docked DevTools: the viewport is narrower than the window, so the dock rect
// overhangs on the right and must be trimmed instead of covering the panel.
assert.deepEqual(
  clipViewRectToViewport({ x: 617, y: 96, width: 525, height: 700 }, { width: 820, height: 900 }),
  { x: 617, y: 96, width: 203, height: 700 },
);

// Bottom-docked DevTools trims the height the same way.
assert.deepEqual(
  clipViewRectToViewport({ x: 100, y: 96, width: 400, height: 700 }, { width: 1440, height: 500 }),
  { x: 100, y: 96, width: 400, height: 404 },
);

// A rect pushed entirely outside the viewport collapses, which the caller
// reports as not visible rather than as a stray view parked over a neighbour.
assert.deepEqual(
  clipViewRectToViewport({ x: 900, y: 96, width: 525, height: 700 }, { width: 820, height: 900 }),
  { x: 820, y: 96, width: 0, height: 700 },
);

// Negative offsets (a dock scrolled above the viewport) clamp at the origin.
assert.deepEqual(
  clipViewRectToViewport({ x: -40, y: -30, width: 300, height: 200 }, { width: 820, height: 900 }),
  { x: 0, y: 0, width: 260, height: 170 },
);

// Non-finite measurements must not produce NaN bounds.
assert.deepEqual(
  clipViewRectToViewport({ x: Number.NaN, y: 0, width: Number.NaN, height: 200 }, { width: 820, height: 900 }),
  { x: 0, y: 0, width: 0, height: 200 },
);

// The Browser Tools panel can make its preview grid track shorter than the
// native host's minimum height. CSS clips the host, but Electron does not clip
// WebContentsView, so the native bounds must also stop at the preview panel.
assert.deepEqual(
  clipViewRectToRect(
    { x: 710, y: 198, width: 633, height: 260 },
    { x: 693, y: 183, width: 667, height: 209 },
  ),
  { x: 710, y: 198, width: 633, height: 194 },
);

// A native host fully inside its preview panel stays unchanged.
assert.deepEqual(
  clipViewRectToRect(
    { x: 710.2, y: 198.4, width: 632.6, height: 180.2 },
    { x: 693, y: 183, width: 667, height: 209 },
  ),
  { x: 710, y: 198, width: 633, height: 181 },
);

console.log('internal-browser view bounds: OK');

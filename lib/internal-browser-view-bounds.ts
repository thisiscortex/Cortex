export interface ViewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/**
 * Intersects a renderer-measured view rect with another renderer rect.
 *
 * Electron's `WebContentsView` does not inherit CSS overflow clipping from the
 * element used as its visual host. Keeping this calculation shared and tested
 * lets the renderer apply the same rounded bounds both to the viewport and to
 * an overflow-clipping layout container.
 */
export function clipViewRectToRect(rect: ViewRect, clipRect: ViewRect): ViewRect {
  const source = normalizeRect(rect);
  const clip = normalizeRect(clipRect);

  const left = clamp(source.left, clip.left, clip.right);
  const top = clamp(source.top, clip.top, clip.bottom);
  const right = clamp(source.right, clip.left, clip.right);
  const bottom = clamp(source.bottom, clip.top, clip.bottom);

  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/**
 * Clips a DOM rect measured in the renderer to the renderer's own viewport.
 *
 * The internal browser page lives in a native `WebContentsView` that Electron
 * positions in *window* coordinates and never clips against the renderer's
 * layout. Whenever the renderer viewport is smaller than the window — docked
 * DevTools takes a strip of the window off the page, or the workspace columns
 * overflow a narrow window — the measured host rect reaches outside that
 * viewport, and the unclipped native view paints over whatever sits next to
 * the page (the DevTools panel, in the reported bug).
 *
 * Clipping here keeps the native view inside the area the renderer actually
 * owns, so it lines up with its React host instead of covering its neighbour.
 * A rect that ends up fully outside the viewport collapses to zero size, which
 * callers treat as "not visible".
 *
 * Note: this assumes the renderer viewport shares its origin with the window
 * content area, which holds for DevTools docked right or bottom (Electron's
 * defaults). Docked *left* shifts the viewport origin by an amount neither the
 * renderer nor the main process can read back, so that case stays imprecise.
 */
export function clipViewRectToViewport(rect: ViewRect, viewport: ViewportSize): ViewRect {
  const maxWidth = Math.max(0, Math.floor(viewport.width));
  const maxHeight = Math.max(0, Math.floor(viewport.height));

  return clipViewRectToRect(rect, {
    x: 0,
    y: 0,
    width: maxWidth,
    height: maxHeight,
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function normalizeRect(rect: ViewRect): { left: number; top: number; right: number; bottom: number } {
  const x = finiteRound(rect.x);
  const y = finiteRound(rect.y);
  const width = Number.isFinite(rect.width) ? Math.max(0, rect.width) : 0;
  const height = Number.isFinite(rect.height) ? Math.max(0, rect.height) : 0;

  return {
    left: x,
    top: y,
    right: finiteRound((Number.isFinite(rect.x) ? rect.x : 0) + width),
    bottom: finiteRound((Number.isFinite(rect.y) ? rect.y : 0) + height),
  };
}

function finiteRound(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

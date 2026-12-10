import type { CSSProperties } from 'react';

const EDGE = 18;
const STACK_WIDTH = 360;
const MIN_WIDTH = 220;
// Room a toast needs above an avoided region before the stack flips to the top.
const MIN_HEIGHT = 140;
const CORNER_REACH = 120;

export type ToastCorner = 'auto' | 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export const TOAST_CORNERS: readonly ToastCorner[] = ['auto', 'top-right', 'top-left', 'bottom-right', 'bottom-left'];

type Rect = { left: number; right: number; top: number; bottom: number };

/**
 * Where the stack can sit without being painted over or covering something the
 * user is typing in. A native view (the internal browser's page) draws above
 * the whole DOM, so the stack moves beside any native view covering its
 * corner. `avoid` regions (the chat composer) stay visible: a bottom stack
 * rises above them, or flips to the top when there is no room left.
 * Returns only the properties that differ from the stylesheet's bottom-right.
 */
export function toastPlacement(
  viewportWidth: number,
  viewportHeight: number,
  hosts: ReadonlyArray<Rect>,
  avoid: ReadonlyArray<Rect> = [],
  corner: ToastCorner = 'auto',
): CSSProperties {
  const atTop = corner === 'top-right' || corner === 'top-left';
  const onLeft = corner === 'top-left' || corner === 'bottom-left';
  const width = Math.min(STACK_WIDTH, viewportWidth - EDGE * 2);
  const style: CSSProperties = {};
  const edgeY = atTop ? EDGE : viewportHeight - EDGE;
  const nearCorner = (rect: Rect) => (atTop
    ? rect.top < edgeY + CORNER_REACH && rect.bottom > edgeY
    : rect.bottom > edgeY - CORNER_REACH && rect.top < edgeY);

  let span = onLeft
    ? { left: EDGE, right: EDGE + width }
    : { left: viewportWidth - EDGE - width, right: viewportWidth - EDGE };
  if (onLeft) Object.assign(style, { right: 'auto', left: EDGE });

  const covering = hosts.filter((rect) => rect.right > span.left && rect.left < span.right && nearCorner(rect));
  if (covering.length > 0 && !onLeft) {
    const clearLeft = Math.min(...covering.map((rect) => rect.left));
    if (clearLeft - EDGE >= width + EDGE) {
      style.right = viewportWidth - clearLeft + EDGE;
      span = { left: clearLeft - EDGE - width, right: clearLeft - EDGE };
    } else {
      // Not enough room beside it: use the left edge, narrowed to the clear
      // strip (never below a readable minimum).
      const narrowed = Math.max(MIN_WIDTH, clearLeft - EDGE * 2);
      Object.assign(style, { right: 'auto', left: EDGE, width: narrowed });
      span = { left: EDGE, right: EDGE + narrowed };
    }
  } else if (covering.length > 0) {
    const clearRight = Math.max(...covering.map((rect) => rect.right));
    if (viewportWidth - clearRight - EDGE >= width + EDGE) {
      style.left = clearRight + EDGE;
      span = { left: clearRight + EDGE, right: clearRight + EDGE + width };
    } else {
      const narrowed = Math.max(MIN_WIDTH, viewportWidth - clearRight - EDGE * 2);
      Object.assign(style, { left: 'auto', right: EDGE, width: narrowed });
      span = { left: viewportWidth - EDGE - narrowed, right: viewportWidth - EDGE };
    }
  }

  const inColumn = avoid.filter((rect) => rect.right > span.left && rect.left < span.right && rect.bottom > rect.top);
  if (atTop) {
    const below = inColumn.filter((rect) => rect.top < viewportHeight / 2).map((rect) => rect.bottom + EDGE);
    Object.assign(style, { bottom: 'auto', top: Math.max(EDGE, ...below) });
    return style;
  }
  const above = inColumn.filter((rect) => rect.bottom > viewportHeight / 2).map((rect) => viewportHeight - rect.top + EDGE);
  const bottom = Math.max(EDGE, ...above);
  if (bottom === EDGE) return style;
  if (viewportHeight - bottom - EDGE >= MIN_HEIGHT) style.bottom = bottom;
  else Object.assign(style, { bottom: 'auto', top: EDGE });
  return style;
}

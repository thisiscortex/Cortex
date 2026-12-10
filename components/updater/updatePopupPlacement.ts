import type { CSSProperties } from 'react';
import { toastPlacement } from '../task-notifications/toastPlacement';

export const UPDATE_POPUP_WIDTH_PX = 320;
const UPDATE_POPUP_EDGE_PX = 18;

type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };

export function readFontScale(): number {
  const raw = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--font-scale'));
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function toLogical(rect: Rect, scale: number): Rect {
  return {
    left: rect.left / scale, right: rect.right / scale,
    top: rect.top / scale, bottom: rect.bottom / scale,
    width: rect.width / scale, height: rect.height / scale,
  };
}

function overlapsPopup(placement: CSSProperties, viewportWidth: number, hosts: Rect[]): boolean {
  const width = typeof placement.width === 'number' ? placement.width : UPDATE_POPUP_WIDTH_PX;
  const left = typeof placement.left === 'number'
    ? placement.left
    : viewportWidth - (typeof placement.right === 'number' ? placement.right : UPDATE_POPUP_EDGE_PX) - width;
  const right = left + width;
  return hosts.some((host) => host.right > left && host.left < right);
}

/**
 * Placement for the update popup, in the units its CSS uses. `body` is scaled
 * with `zoom: var(--font-scale)`, so a fixed child's right/bottom/width are
 * multiplied by the scale on screen, while viewport size and native-view rects
 * are measured in screen pixels. Convert the measurements to logical pixels
 * first; otherwise offsets overshoot and the popup lands under a native view.
 * Hidden only when neither the right nor the left corner is clear.
 */
export function updatePopupPlacement(
  viewportWidth: number,
  viewportHeight: number,
  hostRects: Rect[],
  avoidRects: Rect[],
  scale: number,
): CSSProperties {
  const vw = viewportWidth / scale;
  const vh = viewportHeight / scale;
  const hosts = hostRects.map((r) => toLogical(r, scale));
  const avoid = avoidRects.map((r) => toLogical(r, scale));
  for (const corner of ['auto', 'bottom-left'] as const) {
    const placement = toastPlacement(vw, vh, hosts, avoid, corner);
    const base: CSSProperties = { ...placement, width: typeof placement.width === 'number' ? placement.width : UPDATE_POPUP_WIDTH_PX };
    if (!overlapsPopup(base, vw, hosts)) return base;
  }
  return { display: 'none' };
}

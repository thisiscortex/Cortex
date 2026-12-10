import { useLayoutEffect, useState, type RefObject } from 'react';

export type BesidePanelPlacement = { left: number; top: number | 'auto'; bottom: number | 'auto'; maxHeight: number };

/**
 * Where a popup should sit (position: fixed) next to the + panel that contains
 * `anchorRef`: beside it, level with the trigger row when there is room below it
 * (otherwise bottom-aligned with the panel), on whichever side fits. The result is in
 * CSS px of the zoomed body, so it can be applied to a body portal directly.
 * Null means "not inside the + panel, or no room": the caller keeps its inline layout.
 */
export function useBesidePanelPlacement(open: boolean, anchorRef: RefObject<HTMLElement | null>, width: number) {
  const [placement, setPlacement] = useState<BesidePanelPlacement | null>(null);
  useLayoutEffect(() => {
    const panel = open ? anchorRef.current?.closest<HTMLElement>('.plus-menu') : null;
    if (!panel) { setPlacement(null); return; }
    const box = panel.getBoundingClientRect();
    const zoom = panel.offsetWidth ? box.width / panel.offsetWidth : 1;
    const visualWidth = width * zoom;
    const left = box.right + 8 + visualWidth <= window.innerWidth - 8 ? box.right + 8 : box.left - 8 - visualWidth;
    if (left < 8) { setPlacement(null); return; }
    const row = (anchorRef.current?.querySelector('button') ?? anchorRef.current)!.getBoundingClientRect();
    const below = window.innerHeight - row.top + 6 - 8;
    if (below >= 280 * zoom) {
      setPlacement({ left: left / zoom, top: (row.top - 6) / zoom, bottom: 'auto', maxHeight: below / zoom });
    } else {
      const bottom = Math.max(8, window.innerHeight - box.bottom);
      setPlacement({ left: left / zoom, top: 'auto', bottom: bottom / zoom, maxHeight: (box.bottom - 8) / zoom });
    }
  }, [open, anchorRef, width]);
  return placement;
}
